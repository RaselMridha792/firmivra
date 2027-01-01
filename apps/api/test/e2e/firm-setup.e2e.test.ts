// End-to-end: what approve sets up after its commits (R4 step 3). The new firm's settings from the
// application (never the EIN), its KMS key (a job through a fake FirmKeys), and the owner's
// activation link (R2's invite, emailed as Firmivra's approval through a recording NotifyService);
// "Resend owner invite"; ownerInvite read from R0's platform_owner_invites.
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import {
  createPrismaClient,
  type Database,
  runInScope,
  type Scope,
  type TxClient,
} from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { FirmApplicationRecord, PlanningStrategy, PlanningStrategyPage } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { DATABASE } from '../../src/database/database.module.js';
import { loadEnv } from '../../src/config/env.js';
import { FirmApplicationsService } from '../../src/firm-applications/firm-applications.service.js';
import { FirmKeyJob } from '../../src/firm-applications/firm-key-job.js';
import { FIRM_KEYS, type FirmKeys } from '../../src/firm-applications/firm-keys.js';
import { NOTIFY_SERVICE, type NotifyMessage } from '../../src/notify/notify.types.js';
import { STARTER_STRATEGIES } from '../../src/tax-planning/starter-strategies.js';

const fx = inject('fixtures');
let app: INestApplication;
let adminToken: string;
const sent: NotifyMessage<'firm-application.approved'>[] = [];
/** Addresses whose email fails (as SES might). */
const failFor = new Set<string>();
/** Firms whose key KMS can't make yet. */
const keyFails = new Set<string>();

const tag = `r16fs${randomUUID().slice(0, 8)}`;
const ids = {
  settings: randomUUID(),
  key: randomUUID(),
  mailFails: randomUUID(),
  resend: randomUUID(),
  pending: randomUUID(),
  copy: randomUUID(),
  resettle: randomUUID(),
  typed: randomUUID(),
  removed: randomUUID(),
  // Tax Planning Review 3 (R13): the starter strategies (added last, so the others keep their n).
  starter: randomUUID(),
  starterLater: randomUUID(),
  modulesLater: randomUUID(),
};
/** The first Owner of the `starter` firm, once it is in use. */
const starterOwner = { id: randomUUID(), email: `starter-owner-${tag}@firmivra.test` };
/** The primary administrator of `typed` already has a login, under the name another firm knows. */
const existingLogin = { id: randomUUID(), name: 'Name At Another Firm' };
const adminPoolOnly = { id: randomUUID(), email: `admins-pool-${tag}@firmivra.test` };
const email = (n: number) => `owner${n}@${tag}.example.test`;

const stored = (n: number) => ({
  business: {
    practiceType: 'TAX_ACCOUNTING',
    legalName: `Sample Setup ${tag} ${n}`,
    dbaName: null,
    entityType: 'S_CORP',
    email: null,
    phone: null,
    website: null,
    address: {
      line1: '1 Example Way',
      line2: null,
      city: 'Atlanta',
      state: 'GA',
      postalCode: '30301',
    },
    services: ['TAX_PREPARATION', 'PAYROLL'],
  },
  primaryAdmin: {
    fullName: `Jordan Sample ${n}`,
    email: email(n),
    phone: '+14045550199',
    title: null,
    preferredContact: 'EMAIL',
    alternatePhone: null,
  },
  account: {
    requestedPlan: 'STARTER',
    teamSize: 7,
    clientVolume: 'UNDER_100',
    heardFrom: null,
    requestedStartDate: null,
    additionalInfo: null,
  },
  credentials: [],
});

async function as<T>(
  scope: Scope,
  fn: (tx: TxClient) => Promise<T>,
  url = testDatabaseUrls('test_api').owner,
): Promise<T> {
  const owner = createPrismaClient(url, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(owner, scope, fn);
  } finally {
    await owner.$disconnect();
  }
}
const asPlatform = <T>(fn: (tx: TxClient) => Promise<T>) => as({ kind: 'platform' }, fn);
const asFirm = <T>(businessId: string, fn: (tx: TxClient) => Promise<T>) =>
  as({ kind: 'business', businessId }, fn);
/** As the API's own database role, under row-level security (the owner bypasses it). */
const asAppInFirm = <T>(businessId: string, fn: (tx: TxClient) => Promise<T>) =>
  as({ kind: 'business', businessId }, fn, fx.appUrl);

async function tokenFor(address: string): Promise<string> {
  const res = await request(app.getHttpServer())
    .post('/api/v1/dev/token')
    .send({ email: address })
    .expect(200);
  return (res.body as { token: string }).token;
}

const base = (id: string) => `/api/v1/admin/firm-applications/${id}`;
const post = (path: string, token = adminToken) =>
  request(app.getHttpServer()).post(path).set('authorization', `Bearer ${token}`).send({});
const approve = async (id: string) =>
  FirmApplicationRecord.parse((await post(`${base(id)}/approve`).expect(200)).body);
const resend = (id: string, token = adminToken) => post(`${base(id)}/owner-invite`, token);
const open = async (id: string) =>
  FirmApplicationRecord.parse(
    (
      await request(app.getHttpServer())
        .get(base(id))
        .set('authorization', `Bearer ${adminToken}`)
        .expect(200)
    ).body,
  );

/** The firm's owner membership and its invites, read in the firm's scope. */
const ownerOf = (businessId: string) =>
  asFirm(businessId, async (tx) => {
    const membership = await tx.membership.findFirst({
      where: { businessId, role: 'OWNER' },
      include: { user: { select: { email: true } } },
    });
    const invites = await tx.invite.findMany({
      where: { businessId },
      orderBy: { createdAt: 'asc' },
    });
    return { membership, invites };
  });

const fakeKeys: FirmKeys = {
  mode: 'kms',
  ensureKey: (businessId: string) =>
    keyFails.has(businessId)
      ? Promise.reject(new Error('AccessDeniedException'))
      : Promise.resolve(`arn:aws:kms:us-east-1:000000000000:key/${businessId}`),
};

beforeAll(async () => {
  await asPlatform(async (tx) => {
    for (const [key, n] of Object.entries(ids).map(([k], i) => [k, i + 1] as const)) {
      const data = stored(n);
      await tx.firmApplication.create({
        data: {
          id: ids[key as keyof typeof ids],
          legalName: data.business.legalName,
          contactName: data.primaryAdmin.fullName,
          contactEmail: data.primaryAdmin.email,
          contactPhone: data.primaryAdmin.phone,
          // Submit keeps only these of the EIN: never in the firm's settings.
          einLast4: '4321',
          einHash: randomBytes(32),
          data,
        },
      });
    }
    await tx.user.create({
      data: {
        id: existingLogin.id,
        cognitoSub: existingLogin.id,
        pool: 'STAFF',
        email: email(8),
        name: existingLogin.name,
      },
    });
    await tx.user.create({
      data: {
        id: adminPoolOnly.id,
        cognitoSub: adminPoolOnly.id,
        pool: 'ADMIN',
        email: adminPoolOnly.email,
        name: 'Fake R4 admins-pool login',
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
      send: (m: NotifyMessage<'firm-application.approved'>) => {
        if (failFor.has(m.to)) return Promise.reject(new Error('SES is down'));
        sent.push(m);
        return Promise.resolve();
      },
    })
    .overrideProvider(FIRM_KEYS)
    .useValue(fakeKeys)
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.init();
  app = nest;
  adminToken = await tokenFor(fx.users.admin.email);
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  sent.length = 0;
  failFor.clear();
  keyFails.clear();
});

describe('After approve', () => {
  it("copies the entity type, services and team size into the firm's settings, never the EIN", async () => {
    const firm = (await approve(ids.settings)).firm!;
    const settings = await asFirm(firm.id, (tx) =>
      tx.businessSettings.findUniqueOrThrow({ where: { businessId: firm.id } }),
    );
    expect(settings).toMatchObject({
      entityType: 'S_CORP',
      services: ['TAX_PREPARATION', 'PAYROLL'],
      teamSize: 7,
      einEnc: null,
      einLast4: null,
      description: null,
      setupCompletedAt: null,
    });
    const audit = await asFirm(firm.id, (tx) =>
      tx.auditLog.findMany({
        where: { businessId: firm.id, action: 'settings.copied_from_application' },
      }),
    );
    expect(audit).toEqual([
      expect.objectContaining({
        businessId: firm.id,
        actorUserId: fx.users.admin.id,
        entityId: firm.id,
        metadata: {
          applicationId: ids.settings,
          fields: ['entityType', 'services', 'teamSize'],
        },
      }),
    ]);
    // Under row-level security only the new firm's own scope sees them; firm A's never does.
    const count = (scopeId: string) =>
      asAppInFirm(scopeId, (tx) => tx.businessSettings.count({ where: { businessId: firm.id } }));
    expect(await count(firm.id)).toBe(1);
    expect(await count(fx.firmA.id)).toBe(0);
  });

  it("makes the firm's KMS key after the commits and stores it; a failure is made later", async () => {
    const firm = (await approve(ids.key)).firm!;
    await vi.waitFor(async () => {
      const row = await asPlatform((tx) =>
        tx.business.findUniqueOrThrow({ where: { id: firm.id } }),
      );
      expect(row.kmsKeyId).toBe(`arn:aws:kms:us-east-1:000000000000:key/${firm.id}`);
    });
    const audit = await asPlatform((tx) =>
      tx.auditLog.findMany({ where: { action: 'business.key_created', entityId: firm.id } }),
    );
    // A platform event with the firm's id only, never the key's ARN.
    expect(audit).toEqual([expect.objectContaining({ businessId: null, metadata: null })]);
  });

  it('keeps the approval when the key or the email fails; Resend owner invite sends the link', async () => {
    const before = await open(ids.mailFails);
    failFor.add(email(3));
    // The firm's id is not known before approval: fail every key made in this test.
    const job = app.get(FirmKeyJob);
    const start = vi.spyOn(job, 'start').mockImplementation((id) => {
      keyFails.add(id);
      return FirmKeyJob.prototype.start.call(job, id);
    });
    const record = await approve(ids.mailFails);
    start.mockRestore();
    expect(record.status).toBe('APPROVED');
    expect(record.firm).toMatchObject({ slug: before.suggestedSlug, status: 'PENDING_SETUP' });
    const firm = record.firm!;
    await vi.waitFor(async () => {
      expect(job['running'].has(firm.id)).toBe(false);
    });
    expect(
      (await asPlatform((tx) => tx.business.findUniqueOrThrow({ where: { id: firm.id } })))
        .kmsKeyId,
    ).toBeNull();
    // The invite committed before its email failed: the owner is invited, nothing was sent.
    const first = await ownerOf(firm.id);
    expect(first.membership).toMatchObject({ status: 'INVITED', user: { email: email(3) } });
    expect(first.invites).toHaveLength(1);
    expect(sent).toEqual([]);

    // The key: the job tries again.
    keyFails.clear();
    await job.start(firm.id);
    expect(
      (await asPlatform((tx) => tx.business.findUniqueOrThrow({ where: { id: firm.id } })))
        .kmsKeyId,
    ).not.toBeNull();

    // The link: the Super Admin sends a new one; the old one stops working.
    failFor.clear();
    FirmApplicationRecord.parse((await resend(ids.mailFails).expect(200)).body);
    const after = await ownerOf(firm.id);
    expect(after.membership?.id).toBe(first.membership?.id);
    expect(after.invites).toHaveLength(2);
    expect(after.invites[0]?.revokedAt).not.toBeNull();
    expect(after.invites[1]?.revokedAt).toBeNull();
    expect(sent).toHaveLength(1);
    const audit = await asPlatform((tx) =>
      tx.auditLog.findMany({
        where: { action: 'firm_application.owner_invite_resent', entityId: ids.mailFails },
      }),
    );
    expect(audit).toEqual([
      expect.objectContaining({
        businessId: null,
        actorUserId: fx.users.admin.id,
        metadata: { businessId: firm.id, membershipId: first.membership?.id },
      }),
    ]);
  });

  it('invites the primary administrator as owner and emails the link as the approval', async () => {
    const firm = (await approve(ids.resend)).firm!;
    const { membership, invites } = await ownerOf(firm.id);
    expect(membership).toMatchObject({
      role: 'OWNER',
      status: 'INVITED',
      user: { email: email(4) },
    });
    expect(invites).toEqual([
      expect.objectContaining({ email: email(4), name: 'Jordan Sample 4', invitedByUserId: null }),
    ]);
    expect(sent).toHaveLength(1);
    const [message] = sent;
    expect(message).toMatchObject({
      template: 'firm-application.approved',
      to: email(4),
      businessId: null,
      data: { name: 'Jordan Sample 4', legalName: `Sample Setup ${tag} 4` },
    });
    expect(message?.data.link).toMatch(/\/activate#token=[A-Za-z0-9_-]{43}$/);
    expect(message?.data.expiresAt).toEqual(invites[0]?.expiresAt);
    // Nothing reached another firm: the person's only membership is the new firm's.
    expect(
      await asPlatform((tx) =>
        tx.membership.findMany({
          where: { user: { email: email(4) } },
          select: { businessId: true },
        }),
      ),
    ).toEqual([{ businessId: firm.id }]);
  });

  it('answers 409 INVITE_NOT_NEEDED before approval and once the owner has joined', async () => {
    const pending = await resend(ids.pending).expect(409);
    expect(pending.body.error.code).toBe('INVITE_NOT_NEEDED');

    const firm = (await open(ids.resend)).firm!;
    await asFirm(firm.id, (tx) =>
      tx.membership.updateMany({
        where: { businessId: firm.id, role: 'OWNER' },
        data: { status: 'ACTIVE' },
      }),
    );
    sent.length = 0;
    const joined = await resend(ids.resend).expect(409);
    expect(joined.body.error.code).toBe('INVITE_NOT_NEEDED');
    expect(sent).toEqual([]);
    expect((await resend(randomUUID()).expect(404)).body.error.code).toBe('NOT_FOUND');
  });

  it("shows the owner's link from platform_owner_invites: sent, sent again, then accepted", async () => {
    const approved = await approve(ids.copy);
    const firm = approved.firm!;
    const first = await ownerOf(firm.id);
    // Approve's link is Firmivra's: written in platform scope, with the token-free copy.
    expect(first.invites).toEqual([expect.objectContaining({ sentByPlatform: true })]);
    expect(approved.ownerInvite).toEqual({
      status: 'SENT',
      expiresAt: first.invites[0]?.expiresAt.toISOString(),
    });
    expect(approved.history.map((h) => h.type)).toEqual(['OWNER_INVITED', 'APPROVED', 'SUBMITTED']);

    const resent = FirmApplicationRecord.parse((await resend(ids.copy).expect(200)).body);
    const second = await ownerOf(firm.id);
    expect(second.invites.map((i) => [i.sentByPlatform, i.revokedAt === null])).toEqual([
      [true, false],
      [true, true],
    ]);
    expect(resent.ownerInvite?.expiresAt).toBe(second.invites[1]?.expiresAt.toISOString());
    expect(resent.history.filter((h) => h.type === 'OWNER_INVITED')).toHaveLength(2);

    await asFirm(firm.id, (tx) =>
      tx.invite.update({ where: { id: second.invites[1]!.id }, data: { acceptedAt: new Date() } }),
    );
    expect((await open(ids.copy)).ownerInvite?.status).toBe('ACCEPTED');
  });

  it('copies settings an approval could not copy when the owner invite is sent again', async () => {
    // The copy fails once, as if the connection dropped after the firm was created.
    const service = FirmApplicationsService.prototype as unknown as {
      copySettings: () => Promise<void>;
    };
    const copy = vi
      .spyOn(service, 'copySettings')
      .mockRejectedValueOnce(new Error('connection lost'));
    const firm = (await approve(ids.resettle)).firm!;
    copy.mockRestore();
    const settingsOf = () =>
      asFirm(firm.id, (tx) => tx.businessSettings.findUnique({ where: { businessId: firm.id } }));
    // Only the modules are there; the details come with the next invite, beside them.
    const enabledModules = ['calculators', 'esign'];
    expect(await settingsOf()).toMatchObject({ entityType: null, teamSize: null, services: [] });
    await resend(ids.resettle).expect(200);
    const copied = await settingsOf();
    expect(copied).toMatchObject({ entityType: 'S_CORP', teamSize: 7, einEnc: null });
    expect([...copied!.enabledModules].sort()).toEqual(enabledModules);
    // Again: the copy is kept, not repeated.
    await resend(ids.resettle).expect(200);
    const audit = await asFirm(firm.id, (tx) =>
      tx.auditLog.count({
        where: { businessId: firm.id, action: 'settings.copied_from_application' },
      }),
    );
    expect(audit).toBe(1);
  });

  it("resends to the typed name after the link's platform step failed, not the login's name", async () => {
    // The owner's link fails once after the membership committed (the platform step).
    const database = app.get<Database>(DATABASE, { strict: false });
    const withScope = database.withScope.bind(database);
    let failNext = true;
    const spy = vi.spyOn(database, 'withScope').mockImplementation((scope, fn, limits) =>
      withScope(
        scope,
        (tx) => {
          if (scope.kind !== 'platform' || !failNext) return fn(tx);
          const invite = new Proxy(tx.invite, {
            get: (target, key) => {
              if (key === 'create') {
                failNext = false;
                return () => Promise.reject(new Error('connection lost'));
              }
              const value: unknown = Reflect.get(target, key);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
          return fn(
            new Proxy(tx, {
              get: (target, key) => {
                if (key === 'invite') return invite;
                const value: unknown = Reflect.get(target, key);
                return typeof value === 'function' ? value.bind(target) : value;
              },
            }),
          );
        },
        limits,
      ),
    );
    const firm = (await approve(ids.typed)).firm!;
    spy.mockRestore();
    expect(failNext).toBe(false);
    const failed = await ownerOf(firm.id);
    expect(failed.membership).toMatchObject({ status: 'INVITED', userId: existingLogin.id });
    expect(failed.invites).toEqual([]);
    expect(sent).toEqual([]);

    await resend(ids.typed).expect(200);
    const { invites } = await ownerOf(firm.id);
    expect(invites).toEqual([
      expect.objectContaining({ name: 'Jordan Sample 8', email: email(8), sentByPlatform: true }),
    ]);
    expect(sent.map((m) => [m.to, m.data.name])).toEqual([[email(8), 'Jordan Sample 8']]);
  });

  it('never brings back an owner the firm removed: 409 INVITE_NOT_NEEDED, nothing sent', async () => {
    const firm = (await approve(ids.removed)).firm!;
    const first = (await ownerOf(firm.id)).membership!;
    // The applicant joined, made a co-owner, and that co-owner removed them.
    const coOwner = randomUUID();
    await asPlatform((tx) =>
      tx.user.create({
        data: {
          id: coOwner,
          cognitoSub: coOwner,
          pool: 'STAFF',
          email: `co-owner@${tag}.example.test`,
          name: 'Co Owner',
        },
      }),
    );
    await asFirm(firm.id, async (tx) => {
      await tx.membership.update({ where: { id: first.id }, data: { status: 'ACTIVE' } });
      await tx.membership.create({
        data: { businessId: firm.id, userId: coOwner, role: 'OWNER', status: 'ACTIVE' },
      });
      await tx.membership.update({ where: { id: first.id }, data: { status: 'DEACTIVATED' } });
    });
    sent.length = 0;
    const res = await resend(ids.removed).expect(409);
    expect(res.body.error.code).toBe('INVITE_NOT_NEEDED');
    const after = await asFirm(firm.id, (tx) =>
      tx.membership.findUniqueOrThrow({ where: { id: first.id } }),
    );
    expect(after.status).toBe('DEACTIVATED');
    expect((await ownerOf(firm.id)).invites).toHaveLength(1);
    expect(sent).toEqual([]);
  });

  // ---------- Tax Planning Review 3 (R13): starter strategies for every new firm ----------

  const libraryOf = (businessId: string) =>
    asAppInFirm(businessId, (tx) =>
      tx.taxPlanningStrategy.findMany({ where: { businessId }, orderBy: { name: 'asc' } }),
    );

  it("copies the starter strategies into the new firm's own library, and nowhere else", async () => {
    const before = {
      a: await libraryOf(fx.firmA.id),
      b: await libraryOf(fx.firmB.id),
    };
    const firm = (await approve(ids.starter)).firm!;
    const rows = await libraryOf(firm.id);
    expect(rows.map((r) => r.name)).toEqual(STARTER_STRATEGIES.map((s) => s.name).sort());
    for (const row of rows) {
      const s = STARTER_STRATEGIES.find((x) => x.name === row.name)!;
      expect(row).toMatchObject({
        businessId: firm.id,
        category: s.category,
        defaultPriority: s.defaultPriority,
        description: s.description,
        eligibility: { criteria: s.eligibility },
        requiredInputs: s.requiredInputs,
        requiredDocuments: s.requiredDocuments,
        implementationChecklist: s.implementationChecklist.map((label) => ({ label })),
        active: true,
        archivedAt: null,
        // Nobody of the firm made them: they came with the firm.
        createdByUserId: null,
      });
    }
    // Existing firms keep exactly what they have: the rows they had are untouched, and none of
    // the starter set was added to them by this approval.
    for (const [firmId, had] of [
      [fx.firmA.id, before.a],
      [fx.firmB.id, before.b],
    ] as const) {
      const now = await libraryOf(firmId);
      expect(now.filter((r) => had.some((h) => h.id === r.id))).toEqual(had);
      expect(now.filter((r) => r.createdByUserId === null).map((r) => r.id)).toEqual(
        had.filter((r) => r.createdByUserId === null).map((r) => r.id),
      );
    }
    // Under row-level security the new firm's rows are its own: firm A's scope never sees them.
    expect(
      await asAppInFirm(fx.firmA.id, (tx) =>
        tx.taxPlanningStrategy.count({ where: { id: { in: rows.map((r) => r.id) } } }),
      ),
    ).toBe(0);
    const audit = await asFirm(firm.id, (tx) =>
      tx.auditLog.findMany({
        where: { businessId: firm.id, action: 'tax_strategy.starter_set_added' },
      }),
    );
    expect(audit).toEqual([
      expect.objectContaining({
        businessId: firm.id,
        actorUserId: fx.users.admin.id,
        entityId: firm.id,
        metadata: { count: STARTER_STRATEGIES.length },
      }),
    ]);
  });

  it('the firm edits and removes its starter strategies like any strategy of its own', async () => {
    const firmId = (await open(ids.starter)).firm!.id;
    // The firm in use: active, with its Owner signed in.
    await asPlatform(async (tx) => {
      await tx.user.create({
        data: {
          id: starterOwner.id,
          cognitoSub: starterOwner.id,
          pool: 'STAFF',
          email: starterOwner.email,
          name: 'Fake Starter Owner',
        },
      });
      await tx.business.update({ where: { id: firmId }, data: { status: 'ACTIVE' } });
    });
    await asFirm(firmId, (tx) =>
      tx.membership.create({
        data: { businessId: firmId, userId: starterOwner.id, role: 'OWNER', status: 'ACTIVE' },
      }),
    );
    const token = await tokenFor(starterOwner.email);
    const library = (method: 'get' | 'post' | 'patch', path = '', body?: object) => {
      const req = request(app.getHttpServer())
        [method](`/api/v1/business/tax-planning/strategies${path}`)
        .set('x-business-id', firmId)
        .set('authorization', `Bearer ${token}`);
      return body === undefined ? req : req.send(body);
    };
    const listed = PlanningStrategyPage.parse((await library('get').expect(200)).body);
    expect(listed.items.map((s) => s.name)).toEqual(STARTER_STRATEGIES.map((s) => s.name).sort());
    expect(listed.items.every((s) => s.active && !s.archived && s.planCount === 0)).toBe(true);
    const [first, second] = listed.items;

    // Edit one: its name and its words are the firm's to change.
    const renamed = `Fake renamed starter ${tag}`;
    const edited = PlanningStrategy.parse(
      (
        await library('patch', `/${first!.id}`, {
          name: renamed,
          description: 'Fake description the firm wrote.',
          eligibility: ['Fake criterion the firm wrote'],
        }).expect(200)
      ).body,
    );
    expect(edited).toMatchObject({
      name: renamed,
      description: 'Fake description the firm wrote.',
      eligibility: ['Fake criterion the firm wrote'],
    });
    // Remove the other (a strategy is archived, never deleted): it leaves the library.
    const removed = PlanningStrategy.parse(
      (await library('post', `/${second!.id}/archive`).expect(200)).body,
    );
    expect(removed).toMatchObject({ archived: true, active: false });
    const after = PlanningStrategyPage.parse((await library('get').expect(200)).body);
    expect(after.items.map((s) => s.name)).toEqual([renamed]);

    // Nothing brings the starter set back, also when the first owner's invite is sent again:
    // the firm keeps what it has.
    await resend(ids.starter).expect(200);
    expect((await libraryOf(firmId)).map((r) => [r.name, r.archivedAt !== null])).toEqual(
      [
        [renamed, false],
        [second!.name, true],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
  });

  it('turns on modules an approval could not turn on when the owner invite is sent again, and keeps one turned off', async () => {
    const service = FirmApplicationsService.prototype as unknown as {
      turnOnModules: () => Promise<void>;
    };
    const turnOn = vi
      .spyOn(service, 'turnOnModules')
      .mockRejectedValueOnce(new Error('connection lost'));
    // The approval stands without them.
    const firm = (await approve(ids.modulesLater)).firm!;
    turnOn.mockRestore();
    const modulesOf = async () => {
      const row = await asFirm(firm.id, (tx) =>
        tx.businessSettings.findUniqueOrThrow({ where: { businessId: firm.id } }),
      );
      return [...row.enabledModules].sort();
    };
    expect(await modulesOf()).toEqual([]);
    await resend(ids.modulesLater).expect(200);
    expect(await modulesOf()).toEqual(['calculators', 'esign']);
    // One turned off since stays off.
    await asPlatform(
      (tx) => tx.$queryRaw`
        SELECT app_platform_set_business_module(${firm.id}::uuid, 'esign', false, 'Fake reason')`,
    );
    await resend(ids.modulesLater).expect(200);
    expect(await modulesOf()).toEqual(['calculators']);
    expect(
      await asFirm(firm.id, (tx) =>
        tx.auditLog.count({ where: { businessId: firm.id, action: 'module.enabled' } }),
      ),
    ).toBe(2);
  });

  it('adds starter strategies an approval could not add when the owner invite is sent again, once', async () => {
    const service = FirmApplicationsService.prototype as unknown as {
      copyStarterStrategies: () => Promise<void>;
    };
    const copy = vi
      .spyOn(service, 'copyStarterStrategies')
      .mockRejectedValueOnce(new Error('connection lost'));
    // The approval stands without them.
    const firm = (await approve(ids.starterLater)).firm!;
    copy.mockRestore();
    expect(await libraryOf(firm.id)).toEqual([]);
    await resend(ids.starterLater).expect(200);
    expect((await libraryOf(firm.id)).map((r) => r.name)).toEqual(
      STARTER_STRATEGIES.map((s) => s.name).sort(),
    );
    // Again: nothing is added twice, and one audit row says when they came.
    await resend(ids.starterLater).expect(200);
    expect(await libraryOf(firm.id)).toHaveLength(STARTER_STRATEGIES.length);
    expect(
      await asFirm(firm.id, (tx) =>
        tx.auditLog.count({
          where: { businessId: firm.id, action: 'tax_strategy.starter_set_added' },
        }),
      ),
    ).toBe(1);
    // A firm that removed every one of them (archived) is not given them again.
    await asFirm(
      firm.id,
      (tx) =>
        tx.$executeRaw`UPDATE tax_planning_strategies SET archived_at = now(), active = false WHERE business_id = ${firm.id}::uuid`,
    );
    await resend(ids.starterLater).expect(200);
    const kept = await libraryOf(firm.id);
    expect(kept).toHaveLength(STARTER_STRATEGIES.length);
    expect(kept.every((r) => r.archivedAt !== null)).toBe(true);
  });

  it('is for Super Admins only: 401 for a firm login, 403 for an admins-pool login without the role', async () => {
    await resend(ids.copy, await tokenFor(fx.users.ownerA.email)).expect(401);
    const forbidden = await resend(ids.copy, await tokenFor(adminPoolOnly.email)).expect(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');
    await request(app.getHttpServer())
      .post(`${base(ids.copy)}/owner-invite`)
      .send({})
      .expect(401);
  });
});
