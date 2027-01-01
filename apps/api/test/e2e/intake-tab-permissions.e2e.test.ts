// End-to-end: Intake Forms Review 3 (R2-24c), tab-specific permissions. Each builder action works
// by its own Intake Forms permission: Create makes and copies forms, Edit saves and publishes them,
// Delete archives and restores them, and Manage changes sharing and the tab's settings. Giving
// Manage on Intake Forms changes no role and no other module. Owner and Admin keep everything;
// Staff follow their grid too; a client is refused; another firm's form is 404. Synthetic data.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  DashboardPermissions,
  IntakeFormDetail,
  IntakeSettings,
  IntakeShare,
  RolePermissions,
  StaffPermissions,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r224c-${key}-${run}@r224c.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  staffA: person('staff-a'),
  // Tax Preparer's default grid gives Intake Forms View and Create, and nothing more.
  preparerA: person('preparer-a'),
  clientA: person('client-a'),
  ownerB: person('owner-b'),
};
type Who = (typeof people)[keyof typeof people];
const { ownerA, adminA, staffA, preparerA, clientA, ownerB } = people;
const firms = {} as Record<'a' | 'b', string>;
const members = {} as Record<'preparerA' | 'staffA', string>;
const ids = {} as Record<string, string>;

let app: INestApplication;
let appOrigin = '';
const db = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
const inFirm = <T>(firm: 'a' | 'b', work: Parameters<typeof runInScope<T>>[2]) =>
  runInScope(db, { kind: 'business', businessId: firms[firm] }, work);

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
async function call(
  method: Method,
  path: string,
  who: Who,
  body?: object,
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  const pool = who === clientA ? 'CLIENT' : 'STAFF';
  const { token } = await app.get(TokenService).signLocal(who.id, pool);
  let req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', firms[firm])
    .set('authorization', `Bearer ${token}`);
  if (method !== 'get') req = req.set('origin', appOrigin);
  return body === undefined ? req : req.send(body);
}
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const forbidden = (res: Response) => expectError(res, 403, 'FORBIDDEN');

const sections = [
  {
    key: 'about',
    title: 'About you',
    questions: [{ key: 'fullName', type: 'SHORT_ANSWER', label: 'Full name', required: true }],
  },
];
const newForm = (name: string) => ({ name, category: 'PERSONAL_TAX', isTemplate: false, sections });
const saveBody = (name: string) => ({ name, category: 'PERSONAL_TAX', sections });

/** What the member may do in each module (GET /business/dashboard/permissions). */
const grantsOf = async (who: Who) =>
  DashboardPermissions.parse(ok(await call('get', '/dashboard/permissions', who))).grants;
const settingsOf = async (who: Who) =>
  IntakeSettings.parse(ok(await call('get', '/intake-settings', who)));
/** A settings change that differs from what is saved: Require signature turned over. */
const flipSignature = async (who: Who) => {
  const s = await settingsOf(who);
  return { version: s.version, general: { requireSignature: !s.general.requireSignature } };
};
/** The firm gives (or takes) one Intake Forms cell to a whole role (Settings > Users & Roles). */
const setRoleCell = async (role: string, capability: string, granted: boolean) =>
  RolePermissions.parse(
    ok(
      await call('put', `/roles/${role}/permissions`, ownerA, {
        grants: [{ module: 'INTAKE_FORMS', capability, granted }],
        acknowledgeEscalation: true,
      }),
    ),
  );
/** The firm gives one Intake Forms cell to one member only (Staff Management). */
const allowMemberCell = async (member: 'preparerA' | 'staffA', capability: string) =>
  StaffPermissions.parse(
    ok(
      await call('patch', `/staff/${members[member]}/permissions`, ownerA, {
        overrides: [{ module: 'INTAKE_FORMS', capability, mode: 'ALLOW' }],
        acknowledgeEscalation: true,
      }),
    ),
  );

beforeAll(async () => {
  await runInScope(db, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          ...p,
          cognitoSub: p.id,
          pool: key === 'clientA' ? 'CLIENT' : 'STAFF',
          name: `Fake R2-24c ${key}`,
        },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `r224c-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [firm, who, role] of [
    ['a', ownerA, 'OWNER'],
    ['a', adminA, 'ADMIN'],
    ['a', staffA, 'STAFF'],
    ['a', preparerA, 'TAX_PREPARER'],
    ['b', ownerB, 'OWNER'],
  ] as const) {
    const m = await inFirm(firm, (tx) =>
      tx.membership.create({
        data: { businessId: firms[firm], userId: who.id, role, status: 'ACTIVE' },
        select: { id: true },
      }),
    );
    if (who === preparerA) members.preparerA = m.id;
    if (who === staffA) members.staffA = m.id;
  }
  for (const firm of ['a', 'b'] as const) {
    await inFirm(firm, (tx) =>
      tx.service.create({
        data: {
          businessId: firms[firm],
          kind: 'ANNUAL_TAX',
          name: `Individual Tax ${run}`,
          status: 'ACTIVE',
        },
      }),
    );
  }
  await inFirm('a', async (tx) => {
    const client = await tx.client.create({
      data: { businessId: firms.a, displayName: 'Cal Client (fake)' },
      select: { id: true },
    });
    await tx.clientAccount.create({
      data: {
        businessId: firms.a,
        userId: clientA.id,
        clientId: client.id,
        email: clientA.email,
        portalRole: 'PRIMARY',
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
  appOrigin = new URL(env.APP_BASE_URL).origin;
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] }).compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;

  // Firm B's own form, for the cross-firm checks.
  ids.formB = IntakeFormDetail.parse(
    ok(await call('post', '/intake-forms', ownerB, newForm('Fake firm B form'), 'b'), 201),
  ).id;
});

afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

describe('R2-24c: each Intake Forms action works by its own permission', () => {
  it('View and Create only: the member creates and copies a draft, and nothing more', async () => {
    expect((await grantsOf(preparerA)).INTAKE_FORMS).toEqual(['VIEW', 'CREATE']);
    const draft = IntakeFormDetail.parse(
      ok(await call('post', '/intake-forms', preparerA, newForm('Fake R2-24c form')), 201),
    );
    expect(draft).toMatchObject({ status: 'DRAFT', name: 'Fake R2-24c form' });
    ids.form = draft.id;
    const copy = IntakeFormDetail.parse(
      ok(await call('post', `/intake-forms/${ids.form}/duplicate`, preparerA, {}), 201),
    );
    expect(copy.id).not.toBe(ids.form);
    ok(await call('get', '/intake-forms', preparerA));
    ok(await call('get', `/intake-forms/${ids.form}`, preparerA));

    forbidden(await call('put', `/intake-forms/${ids.form}`, preparerA, saveBody('Changed')));
    forbidden(await call('post', `/intake-forms/${ids.form}/publish`, preparerA));
    forbidden(await call('post', `/intake-forms/${ids.form}/archive`, preparerA));
    forbidden(await call('post', `/intake-forms/${ids.form}/restore`, preparerA));
    forbidden(
      await call('put', `/intake-forms/${ids.form}/share`, preparerA, {
        sharing: true,
        portalPublished: false,
      }),
    );
    forbidden(await call('post', `/intake-forms/${ids.form}/share/rotate`, preparerA, {}));
    forbidden(await call('get', '/intake-forms/records-check', preparerA));
    forbidden(await call('put', '/intake-settings', preparerA, await flipSignature(preparerA)));
    forbidden(await call('post', '/intake-settings/reset', preparerA, { confirm: true }));
    forbidden(await call('post', '/intake-settings/test-reminder', preparerA, {}));

    // The refused settings change is in the firm's audit log, as every refused settings write.
    const denied = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { businessId: firms.a, action: 'access.denied' },
        select: { metadata: true },
      }),
    );
    expect(denied.map((d) => d.metadata)).toContainEqual(
      expect.objectContaining({
        category: 'settings',
        method: 'PUT',
        route: '/business/intake-settings',
        role: 'TAX_PREPARER',
      }),
    );
  });

  it('with Edit the member saves and publishes; Archive still needs Delete', async () => {
    await setRoleCell('TAX_PREPARER', 'EDIT', true);
    expect((await grantsOf(preparerA)).INTAKE_FORMS).toEqual(['VIEW', 'CREATE', 'EDIT']);
    ok(await call('put', `/intake-forms/${ids.form}`, preparerA, saveBody('Fake R2-24c form')));
    const live = IntakeFormDetail.parse(
      ok(await call('post', `/intake-forms/${ids.form}/publish`, preparerA)),
    );
    expect(live.status).toBe('PUBLISHED');
    forbidden(await call('post', `/intake-forms/${ids.form}/archive`, preparerA));
  });

  it('with Delete the member archives and restores', async () => {
    await setRoleCell('TAX_PREPARER', 'DELETE', true);
    const gone = IntakeFormDetail.parse(
      ok(await call('post', `/intake-forms/${ids.form}/archive`, preparerA)),
    );
    expect(gone.status).toBe('RETIRED');
    const back = IntakeFormDetail.parse(
      ok(await call('post', `/intake-forms/${ids.form}/restore`, preparerA)),
    );
    expect(back).toMatchObject({ status: 'DRAFT', archived: false });
    ok(await call('post', `/intake-forms/${ids.form}/publish`, preparerA));
    // Settings are still Manage.
    forbidden(await call('get', '/intake-forms/records-check', preparerA));
  });

  it('Manage on Intake Forms for one member opens sharing and settings, and changes no role or other module', async () => {
    const grantsBefore = await grantsOf(preparerA);
    const roleBefore = RolePermissions.parse(
      ok(await call('get', '/roles/TAX_PREPARER/permissions', ownerA)),
    );
    const memberBefore = StaffPermissions.parse(
      ok(await call('get', `/staff/${members.preparerA}/permissions`, ownerA)),
    );

    const saved = await allowMemberCell('preparerA', 'MANAGE');
    expect(saved.role).toBe('TAX_PREPARER');

    const grantsAfter = await grantsOf(preparerA);
    expect(grantsAfter.INTAKE_FORMS).toEqual([...(grantsBefore.INTAKE_FORMS ?? []), 'MANAGE']);
    expect({ ...grantsAfter, INTAKE_FORMS: [] }).toEqual({ ...grantsBefore, INTAKE_FORMS: [] });
    // The role's grid is untouched; the member keeps their role; only that one cell differs.
    expect(
      RolePermissions.parse(ok(await call('get', '/roles/TAX_PREPARER/permissions', ownerA))).cells,
    ).toEqual(roleBefore.cells);
    const memberAfter = StaffPermissions.parse(
      ok(await call('get', `/staff/${members.preparerA}/permissions`, ownerA)),
    );
    expect(memberAfter.role).toBe(memberBefore.role);
    const changed = memberAfter.cells.filter((c) => {
      const was = memberBefore.cells.find(
        (b) => b.module === c.module && b.capability === c.capability,
      );
      return was?.granted !== c.granted;
    });
    expect(changed.map((c) => [c.module, c.capability, c.granted])).toEqual([
      ['INTAKE_FORMS', 'MANAGE', true],
    ]);
    const membership = await inFirm('a', (tx) =>
      tx.membership.findUniqueOrThrow({ where: { id: members.preparerA }, select: { role: true } }),
    );
    expect(membership.role).toBe('TAX_PREPARER');

    const share = IntakeShare.parse(
      ok(
        await call('put', `/intake-forms/${ids.form}/share`, preparerA, {
          sharing: true,
          portalPublished: false,
        }),
      ),
    );
    expect(share).toMatchObject({ main: false, sharing: true });
    ok(await call('post', `/intake-forms/${ids.form}/share/rotate`, preparerA, {}));
    ok(await call('get', '/intake-forms/records-check', preparerA));
    const change = await flipSignature(preparerA);
    const s = IntakeSettings.parse(ok(await call('put', '/intake-settings', preparerA, change)));
    expect(s.general.requireSignature).toBe(change.general.requireSignature);
    ok(await call('post', '/intake-settings/reset', preparerA, { confirm: true }));
    expect((await call('post', '/intake-settings/test-reminder', preparerA, {})).status).not.toBe(
      403,
    );
  });

  it("another firm's form is 404, whatever the member may do", async () => {
    for (const [method, path, body] of [
      ['get', `/intake-forms/${ids.formB}`, undefined],
      ['put', `/intake-forms/${ids.formB}`, saveBody('Not yours')],
      ['post', `/intake-forms/${ids.formB}/publish`, undefined],
      ['post', `/intake-forms/${ids.formB}/duplicate`, {}],
      ['post', `/intake-forms/${ids.formB}/archive`, undefined],
      ['post', `/intake-forms/${ids.formB}/restore`, undefined],
      ['put', `/intake-forms/${ids.formB}/share`, { sharing: false, portalPublished: false }],
    ] as const) {
      for (const who of [preparerA, ownerA]) {
        expectError(await call(method, path, who, body), 404, 'NOT_FOUND');
      }
    }
  });

  it('a client is refused the builder and the settings', async () => {
    for (const res of [
      await call('get', '/intake-forms', clientA),
      await call('post', '/intake-forms', clientA, newForm('Nope')),
      await call('post', `/intake-forms/${ids.form}/archive`, clientA),
      await call('put', '/intake-settings', clientA, {
        version: new Date().toISOString(),
        general: { requireSignature: false },
      }),
    ]) {
      expect(res.status, JSON.stringify(res.body)).toBe(403);
    }
  });
});

describe('R2-24c: Owner and Admin keep everything; Staff follow their grid', () => {
  it('Owner and Admin create, save, publish, copy, archive, restore, share and change settings', async () => {
    for (const who of [ownerA, adminA]) {
      const f = IntakeFormDetail.parse(
        ok(await call('post', '/intake-forms', who, newForm(`Fake ${who.email} form`)), 201),
      );
      ok(await call('put', `/intake-forms/${f.id}`, who, saveBody(`Fake ${who.email} form`)));
      ok(await call('post', `/intake-forms/${f.id}/publish`, who));
      ok(await call('post', `/intake-forms/${f.id}/duplicate`, who, {}), 201);
      ok(
        await call('put', `/intake-forms/${f.id}/share`, who, {
          sharing: true,
          portalPublished: false,
        }),
      );
      ok(await call('post', `/intake-forms/${f.id}/archive`, who));
      ok(await call('post', `/intake-forms/${f.id}/restore`, who));
      ok(await call('get', '/intake-forms/records-check', who));
      ok(await call('put', '/intake-settings', who, await flipSignature(who)));
    }
  });

  it("Staff: View, Create and Edit by default; Delete and Manage only when the firm gives them; the firm's change to the role counts", async () => {
    expect((await grantsOf(staffA)).INTAKE_FORMS).toEqual(['VIEW', 'CREATE', 'EDIT']);
    const f = IntakeFormDetail.parse(
      ok(await call('post', '/intake-forms', staffA, newForm('Fake staff form')), 201),
    );
    ok(await call('post', `/intake-forms/${f.id}/publish`, staffA));
    forbidden(await call('post', `/intake-forms/${f.id}/archive`, staffA));
    forbidden(
      await call('put', `/intake-forms/${f.id}/share`, staffA, {
        sharing: true,
        portalPublished: false,
      }),
    );
    forbidden(await call('put', '/intake-settings', staffA, await flipSignature(staffA)));
    forbidden(await call('get', '/intake-forms/records-check', staffA));

    // Delete for this Staff member only: Archive opens, Manage stays closed.
    await allowMemberCell('staffA', 'DELETE');
    ok(await call('post', `/intake-forms/${f.id}/archive`, staffA));
    forbidden(await call('get', '/intake-forms/records-check', staffA));

    // The firm takes Create from the Staff role: Staff can no longer create; back to the default.
    await setRoleCell('STAFF', 'CREATE', false);
    forbidden(await call('post', '/intake-forms', staffA, newForm('Fake staff form 2')));
    ok(await call('delete', '/roles/STAFF/permissions', ownerA));
    ok(await call('post', '/intake-forms', staffA, newForm('Fake staff form 3')), 201);
  });
});
