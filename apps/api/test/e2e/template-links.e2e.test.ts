// End-to-end: T75 Templates Review 3 DB items. Tenant-safe composite FKs, RLS, role 403 for
// Staff writes, cross-firm 404 on every record id, fixed-value enums, zod-parsed JSON,
// one approval per bookkeeping draft report and a no-login hashed unsubscribe token.
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { AppModule } from '../../src/app.module.js';
import { CatalogServicesService } from '../../src/catalog/catalog-services.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import {
  hashUnsubscribeToken,
  makeUnsubscribeToken,
  TemplateLinksService,
  UNSUBSCRIBE_TOKEN_DAYS,
} from '../../src/templates/template-links.service.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `t75l-${key}-${run}@t75.test` });
const people = {
  ownerA: person('owner-a'),
  staffA: person('staff-a'),
  ownerB: person('owner-b'),
};
type Who = (typeof people)[keyof typeof people];
const firms = {} as Record<'a' | 'b', string>;
const ids = {} as Record<
  | 'tpla'
  | 'tplb'
  | 'esigna'
  | 'esignb'
  | 'clienta'
  | 'clientb'
  | 'servicea'
  | 'serviceb'
  | 'pkga'
  | 'pkgb'
  | 'reporta'
  | 'reportb',
  string
>;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.54.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.5`;

let app: NestExpressApplication;

async function inScope<T>(
  scope: Parameters<typeof runInScope>[1],
  work: Parameters<typeof runInScope<T>>[2],
): Promise<T> {
  const db = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(db, scope, work);
  } finally {
    await db.$disconnect();
  }
}
const inFirm = <T>(firm: 'a' | 'b', work: Parameters<typeof runInScope<T>>[2]) =>
  inScope<T>({ kind: 'business', businessId: firms[firm] }, work);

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

async function call(
  method: 'get' | 'post' | 'put' | 'delete',
  path: string,
  who: Who | undefined,
  body?: object,
  firm: 'a' | 'b' = 'a',
) {
  let req = request(app.getHttpServer())
    [method](`/api/v1/business/template-links${path}`)
    .set('x-business-id', firms[firm])
    .set('x-forwarded-for', viewer());
  if (who) req = req.set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}

const codeOf = (res: request.Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: request.Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);
/** One of firm A's templates of a kind, active unless told otherwise (M18). */
const active = async (
  kind: 'INTAKE_ORGANIZER' | 'ENGAGEMENT_AGREEMENT' | 'TAX_WORKFLOW' | 'TASK',
  extra: { status?: 'DRAFT'; access?: 'PRIVATE' } = {},
) =>
  (
    await inFirm('a', (tx) =>
      tx.messageTemplate.create({
        data: {
          businessId: firms.a,
          kind,
          name: mark(kind),
          body: '<p>Fake body</p>',
          status: 'ACTIVE',
          ownerUserId: people.ownerA.id,
          ...extra,
        },
        select: { id: true },
      }),
    )
  ).id;
const mark = (what: string) => `Fake ${what} ${run} ${randomUUID().slice(0, 6)}`;

beforeAll(async () => {
  await inScope({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: 'STAFF',
          email: p.email,
          name: `Fake T75 ${key}`,
        },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `t75l-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [firm, who, role] of [
    ['a', people.ownerA, 'OWNER'],
    ['a', people.staffA, 'STAFF'],
    ['b', people.ownerB, 'OWNER'],
  ] as const) {
    await inFirm(firm, (tx) =>
      tx.membership.create({
        data: { businessId: firms[firm], userId: who.id, role, status: 'ACTIVE' },
      }),
    );
  }
  for (const firm of ['a', 'b'] as const) {
    await inFirm(firm, async (tx) => {
      ids[`tpl${firm}`] = (
        await tx.messageTemplate.create({
          data: {
            businessId: firms[firm],
            kind: 'EMAIL',
            name: mark(`template ${firm}`),
            subject: 'Fake subject',
            body: '<p>Fake body</p>',
            ownerUserId: people[`owner${firm.toUpperCase()}` as 'ownerA' | 'ownerB'].id,
          },
        })
      ).id;
      ids[`esign${firm}`] = (
        await tx.esignTemplate.create({
          data: {
            businessId: firms[firm],
            name: mark(`esign ${firm}`),
            visibility: 'FIRM',
            ownerUserId: people[`owner${firm.toUpperCase()}` as 'ownerA' | 'ownerB'].id,
          },
        })
      ).id;
      ids[`client${firm}`] = (
        await tx.client.create({
          data: { businessId: firms[firm], displayName: mark(`client ${firm}`) },
        })
      ).id;
      ids[`service${firm}`] = (
        await tx.service.create({
          data: {
            businessId: firms[firm],
            kind: 'BOOKKEEPING',
            name: mark(`service ${firm}`),
          },
        })
      ).id;
      ids[`pkg${firm}`] = (
        await tx.servicePackage.create({
          data: {
            businessId: firms[firm],
            name: mark(`package ${firm}`),
            shortDescription: 'Fake package',
          },
        })
      ).id;
      const engagement = await tx.engagement.create({
        data: {
          businessId: firms[firm],
          clientId: ids[`client${firm}`],
          serviceId: ids[`service${firm}`],
          title: mark(`engagement ${firm}`),
          billingInterval: 'MONTHLY',
        },
      });
      await tx.bookkeepingProfile.create({
        data: { businessId: firms[firm], engagementId: engagement.id, status: 'ON_TRACK' },
      });
      ids[`report${firm}`] = (
        await tx.bookkeepingReport.create({
          data: {
            businessId: firms[firm],
            engagementId: engagement.id,
            reportType: 'PROFIT_LOSS',
            periodLabel: 'Fake 2035 period',
          },
        })
      ).id;
    });
  }

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'error',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app, env);
  await app.listen(0, '127.0.0.1');
});

afterAll(async () => {
  await app?.close();
});

describe('Templates Review 3 DB items', () => {
  it('refuses a foreign firm and a Staff writer', async () => {
    const foreign = await call('get', '/esign', people.ownerA, undefined, 'b');
    expectError(foreign, 404, 'NOT_FOUND');
    expectError(
      await call('post', '/audience-groups', people.staffA, {
        name: mark('denied'),
        criteria: {},
      }),
      403,
      'FORBIDDEN',
    );
  });

  it('links an agreement template to a Firm Sign template with a zod-parsed mapping and tenant-safe FKs', async () => {
    const created = await call('post', '/esign', people.ownerA, {
      templateId: ids.tpla,
      esignTemplateId: ids.esigna,
      fieldMapping: [{ source: 'Client Name', target: 'Signer Name' }],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = (created.body as { id: string }).id;
    expect((await call('get', '/esign', people.ownerA)).body).toEqual(
      expect.arrayContaining([expect.objectContaining({ id })]),
    );
    expect(
      (
        await call('put', `/esign/${id}`, people.ownerA, {
          fieldMapping: [{ source: 'Client Name', target: 'Full Name' }],
        })
      ).status,
    ).toBe(200);
    expectError(await call('get', `/esign/${id}`, people.ownerB), 404, 'NOT_FOUND');
    expectError(
      await call('post', '/esign', people.ownerA, {
        templateId: ids.tplb,
        esignTemplateId: ids.esigna,
      }),
      404,
      'NOT_FOUND',
    );
    const deleted = await call('delete', `/esign/${id}`, people.ownerA);
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
  });

  it('saving a Firm Sign link again replaces it, so an agreement opens one template (R3-R02)', async () => {
    const other = await inFirm('a', (tx) =>
      tx.esignTemplate.create({
        data: {
          businessId: firms.a,
          name: mark('esign second'),
          visibility: 'FIRM',
          ownerUserId: people.ownerA.id,
        },
      }),
    );
    const mine = async () =>
      (
        (await call('get', '/esign', people.ownerA)).body as {
          id: string;
          templateId: string;
          esignTemplateId: string;
          fieldMapping: { source: string; target: string }[];
        }[]
      ).filter((l) => l.templateId === ids.tpla);
    const save = async (esignTemplateId: string | undefined, target: string) => {
      const res = await call('post', '/esign', people.ownerA, {
        templateId: ids.tpla,
        esignTemplateId,
        fieldMapping: [{ source: 'Client Name', target }],
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return (res.body as { id: string }).id;
    };
    await save(ids.esigna, 'Signer Name');
    // The same template with another mapping, then another template: each is the only link.
    await save(ids.esigna, 'Full Name');
    expect(await mine()).toMatchObject([
      { esignTemplateId: ids.esigna, fieldMapping: [{ target: 'Full Name' }] },
    ]);
    const last = await save(other.id, 'Signer Name');
    expect(await mine()).toMatchObject([{ id: last, esignTemplateId: other.id }]);
    // Removing it leaves none: an older choice does not come back.
    expect((await call('delete', `/esign/${last}`, people.ownerA)).status).toBe(200);
    expect(await mine()).toEqual([]);
  });

  it('keeps audience groups, opt-outs, workflow and service/package links tenant-scoped', async () => {
    const group = await call('post', '/audience-groups', people.ownerA, {
      name: mark('audience'),
      criteria: { clientTypes: ['INDIVIDUAL'] },
    });
    expect(group.status).toBe(201);
    expect(
      (
        await call('put', `/audience-groups/${(group.body as { id: string }).id}`, people.ownerA, {
          name: mark('renamed audience'),
        })
      ).status,
    ).toBe(200);

    const optOut = await call(
      'post',
      '/opt-outs',
      people.ownerB,
      {
        clientId: ids.clientb,
        channel: 'SMS',
        category: 'ANNOUNCEMENT',
        source: 'SETTINGS',
      },
      'b',
    );
    expect(optOut.status, JSON.stringify(optOut.body)).toBe(201);
    expectError(
      await call('post', '/opt-outs', people.ownerA, {
        clientId: ids.clientb,
        channel: 'EMAIL',
      }),
      404,
      'NOT_FOUND',
    );

    const wf = await call('post', '/workflows', people.ownerA, {
      templateId: ids.tpla,
      module: 'TAX',
      workflowKey: 'Fake workflow',
    });
    expect(wf.status).toBe(201);

    const svc = await call('post', '/services', people.ownerA, {
      serviceId: ids.servicea,
      kind: 'INTAKE',
      templateId: await active('INTAKE_ORGANIZER'),
    });
    expect(svc.status).toBe(201);
    const agreement = await active('ENGAGEMENT_AGREEMENT');
    const pkg = await call('post', '/packages', people.ownerA, {
      packageId: ids.pkga,
      kind: 'AGREEMENT',
      templateId: agreement,
    });
    expect(pkg.status, JSON.stringify(pkg.body)).toBe(201);
    expectError(
      await call('post', '/packages', people.ownerA, {
        packageId: ids.pkgb,
        kind: 'AGREEMENT',
        templateId: agreement,
      }),
      404,
      'NOT_FOUND',
    );
  });

  it('maps only an active template of the kind that fits, once (M18)', async () => {
    const map = (body: object) => call('post', '/services', people.ownerA, body);
    const serviceId = ids.servicea;
    const draft = await active('TAX_WORKFLOW', { status: 'DRAFT' });
    expectError(
      await map({ serviceId, kind: 'WORKFLOW', templateId: draft }),
      400,
      'TEMPLATE_NOT_ACTIVE',
    );
    const workflow = await active('TAX_WORKFLOW');
    expectError(
      await map({ serviceId, kind: 'INTAKE', templateId: workflow }),
      400,
      'TEMPLATE_KIND_MISMATCH',
    );
    const made = await map({ serviceId, kind: 'WORKFLOW', templateId: workflow });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const { id } = made.body as { id: string };
    expectError(
      await map({ serviceId, kind: 'WORKFLOW', templateId: workflow }),
      400,
      'INVALID_LINK',
    );
    expectError(
      await call('put', `/services/${id}`, people.ownerA, { kind: 'AGREEMENT' }),
      400,
      'TEMPLATE_KIND_MISMATCH',
    );
    expectError(
      await call('post', '/services', people.staffA, {
        serviceId,
        kind: 'WORKFLOW',
        templateId: workflow,
      }),
      403,
      'FORBIDDEN',
    );
  });

  it('lists one service’s mapped templates, and hides a private one’s name (M18)', async () => {
    const service = await inFirm('a', (tx) =>
      tx.service.create({
        data: { businessId: firms.a, kind: 'PAYROLL', name: mark('mapped service') },
      }),
    );
    const open = await active('TASK');
    const hidden = await active('TASK', { access: 'PRIVATE' });
    for (const templateId of [open, hidden]) {
      const res = await call('post', '/services', people.ownerA, {
        serviceId: service.id,
        kind: 'WORKFLOW',
        templateId,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    const names = async (who: Who) => {
      const res = await call('get', `/services?serviceId=${service.id}`, who);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return Object.fromEntries(
        (res.body as { templateId: string; template: { name: string } | null }[]).map((l) => [
          l.templateId,
          l.template?.name ?? null,
        ]),
      );
    };
    expect(await names(people.ownerA)).toEqual({
      [open]: expect.any(String),
      [hidden]: expect.any(String),
    });
    expect(await names(people.staffA)).toEqual({ [open]: expect.any(String), [hidden]: null });
    // Another firm's service is not found, and asking for both at once is refused.
    expectError(
      await call('get', `/services?serviceId=${ids.serviceb}`, people.ownerA),
      404,
      'NOT_FOUND',
    );
    expect(
      (await call('get', `/services?serviceId=${service.id}&packageId=${ids.pkga}`, people.ownerA))
        .status,
    ).toBe(400);
  });

  it('a mapped template never blocks deleting a service nobody used (M18)', async () => {
    const service = await inFirm('a', (tx) =>
      tx.service.create({
        data: { businessId: firms.a, kind: 'OTHER', name: mark('unused service') },
      }),
    );
    const templateId = await active('INTAKE_ORGANIZER');
    await call('post', '/services', people.ownerA, {
      serviceId: service.id,
      kind: 'INTAKE',
      templateId,
    });
    await app.get(CatalogServicesService).remove(firms.a, service.id);
    expect(await inFirm('a', (tx) => tx.serviceTemplateLink.count({ where: { templateId } }))).toBe(
      0,
    );
    expect(await inFirm('a', (tx) => tx.messageTemplate.count({ where: { id: templateId } }))).toBe(
      1,
    );
  });

  it('approves one bookkeeping draft report, not the engagement forever', async () => {
    const first = await call('post', '/draft-approvals', people.ownerA, { reportId: ids.reporta });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expectError(
      await call('post', '/draft-approvals', people.ownerA, { reportId: ids.reporta }),
      400,
      'INVALID_LINK',
    );
    expectError(
      await call('post', '/draft-approvals', people.ownerA, { reportId: ids.reportb }),
      404,
      'NOT_FOUND',
    );
  });

  it('confirms a hashed no-login unsubscribe token without naming the client', async () => {
    const token = makeUnsubscribeToken(firms.a);
    const hash = hashUnsubscribeToken(token);
    await inFirm('a', (tx) =>
      tx.announcementUnsubscribeToken.create({
        data: {
          businessId: firms.a,
          tokenHash: hash,
          recipientId: ids.clienta,
          expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      }),
    );
    const before = await request(app.getHttpServer())
      .get(`/api/v1/announcement-unsubscribe/${token}`)
      .set('x-forwarded-for', viewer());
    expect(before.status, JSON.stringify(before.body)).toBe(200);
    expect(JSON.stringify(before.body)).not.toContain(ids.clienta);
    expect(
      (await inFirm('a', (tx) =>
        tx.communicationOptOut.count({
          where: { businessId: firms.a, clientId: ids.clienta },
        }),
      )) === 0,
    ).toBe(true);

    const confirm = await request(app.getHttpServer())
      .post(`/api/v1/announcement-unsubscribe/${token}/confirm`)
      .set('x-forwarded-for', viewer());
    expect(confirm.status, JSON.stringify(confirm.body)).toBe(200);
    const optOut = await inFirm('a', (tx) =>
      tx.communicationOptOut.findFirstOrThrow({
        where: { businessId: firms.a, clientId: ids.clienta },
        select: { channel: true, category: true, source: true },
      }),
    );
    expect(optOut).toEqual({ channel: 'EMAIL', category: 'ANNOUNCEMENT', source: 'LINK' });
    const row = await inFirm('a', (tx) =>
      tx.announcementUnsubscribeToken.findFirstOrThrow({ where: { tokenHash: hash } }),
    );
    expect(row.usedAt).not.toBeNull();
    expectError(
      await request(app.getHttpServer())
        .post(`/api/v1/announcement-unsubscribe/${token}/confirm`)
        .set('x-forwarded-for', viewer()),
      404,
      'NOT_FOUND',
    );
  });

  it('issues a hashed 30-day unsubscribe token for the firm’s own client only (R3-R05)', async () => {
    const links = app.get(TemplateLinksService);
    const issued = await links.issueUnsubscribeToken(firms.a, ids.clienta);
    expect(issued.token.startsWith(`${firms.a}.`)).toBe(true);
    const days = (Date.parse(issued.expiresAt) - Date.now()) / (24 * 60 * 60 * 1000);
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThanOrEqual(UNSUBSCRIBE_TOKEN_DAYS);
    const stored = await inFirm('a', (tx) =>
      tx.announcementUnsubscribeToken.findFirstOrThrow({
        where: { tokenHash: hashUnsubscribeToken(issued.token) },
        select: { tokenHash: true, recipientId: true },
      }),
    );
    expect(stored.recipientId).toBe(ids.clienta);
    expect(stored.tokenHash).not.toContain(issued.token.slice(firms.a.length + 1));

    const info = await request(app.getHttpServer())
      .get(`/api/v1/announcement-unsubscribe/${issued.token}`)
      .set('x-forwarded-for', viewer());
    expect(info.status, JSON.stringify(info.body)).toBe(200);
    expect(info.body.firmSlug).toEqual(expect.any(String));
    expect(JSON.stringify(info.body)).not.toContain(ids.clienta);

    // Another firm's client never gets a token from this firm.
    await expect(links.issueUnsubscribeToken(firms.a, ids.clientb)).rejects.toMatchObject({
      status: 404,
    });
    // A malformed firm prefix is a plain 404, not a database error.
    for (const bad of ['not-a-uuid.abc', `${firms.a}.`, 'nodot']) {
      expectError(
        await request(app.getHttpServer())
          .get(`/api/v1/announcement-unsubscribe/${bad}`)
          .set('x-forwarded-for', viewer()),
        404,
        'NOT_FOUND',
      );
    }
  });
});

describe('R3-R05: the portal client’s own announcement preference', () => {
  const clients = {
    a: { id: randomUUID(), email: `t75l-portal-a-${run}@t75.test` },
    b: { id: randomUUID(), email: `t75l-portal-b-${run}@t75.test` },
  };
  const slugOf = (firm: 'a' | 'b') => `t75l-${firm}-${run}`;
  const prefs = async (
    who: { email: string },
    firm: 'a' | 'b',
    body?: { announcements: boolean },
  ) => {
    const path = `/api/v1/portal/${slugOf(firm)}/me/announcement-preferences`;
    const req = body
      ? request(app.getHttpServer()).put(path).send(body)
      : request(app.getHttpServer()).get(path);
    return req
      .set('x-forwarded-for', viewer())
      .set('authorization', `Bearer ${await tokenFor(who.email)}`);
  };
  const optOuts = (firm: 'a' | 'b') =>
    inFirm(firm, (tx) =>
      tx.communicationOptOut.findMany({
        where: { clientId: ids[`client${firm}`], category: 'ANNOUNCEMENT' },
        select: { channel: true, source: true },
        orderBy: { channel: 'asc' },
      }),
    );

  beforeAll(async () => {
    await inScope({ kind: 'platform' }, async (tx) => {
      for (const c of Object.values(clients))
        await tx.user.create({
          data: { id: c.id, cognitoSub: c.id, pool: 'CLIENT', email: c.email, name: 'Fake Client' },
        });
    });
    for (const firm of ['a', 'b'] as const)
      await inFirm(firm, (tx) =>
        tx.clientAccount.create({
          data: {
            businessId: firms[firm],
            userId: clients[firm].id,
            clientId: ids[`client${firm}`],
            email: clients[firm].email,
            status: 'ACTIVE',
          },
        }),
      );
  });

  it('turns announcements off and on again for the client’s own record only', async () => {
    // The firm-side opt-out test above left rows for these clients: start from none.
    for (const firm of ['a', 'b'] as const)
      await inFirm(firm, (tx) =>
        tx.communicationOptOut.deleteMany({ where: { clientId: ids[`client${firm}`] } }),
      );
    const start = await prefs(clients.a, 'a');
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    expect(start.body).toEqual({ announcements: true });

    const off = await prefs(clients.a, 'a', { announcements: false });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body).toEqual({ announcements: false });
    expect(await optOuts('a')).toEqual([
      { channel: 'EMAIL', source: 'SETTINGS' },
      { channel: 'PORTAL', source: 'SETTINGS' },
    ]);
    expect((await prefs(clients.a, 'a')).body).toEqual({ announcements: false });
    // The other firm's client is untouched.
    expect(await optOuts('b')).toEqual([]);
    expect((await prefs(clients.b, 'b')).body).toEqual({ announcements: true });
    // The change is audited (the switch only).
    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { action: 'client.announcement_preferences_updated', entityId: ids.clienta },
      }),
    );
    expect(audit.length).toBeGreaterThan(0);

    const on = await prefs(clients.a, 'a', { announcements: true });
    expect(on.body).toEqual({ announcements: true });
    expect(await optOuts('a')).toEqual([]);
  });

  it('refuses another firm’s portal, a staff login, and a bad body', async () => {
    // A client of firm B on firm A's portal never reaches A's records.
    const foreign = await prefs(clients.b, 'a');
    expect([401, 403, 404]).toContain(foreign.status);
    const staff = await prefs(people.ownerA, 'a');
    expect([401, 403]).toContain(staff.status);
    const bad = await request(app.getHttpServer())
      .put(`/api/v1/portal/${slugOf('a')}/me/announcement-preferences`)
      .set('x-forwarded-for', viewer())
      .set('authorization', `Bearer ${await tokenFor(clients.a.email)}`)
      .send({ announcements: 'no', extra: 1 });
    expect(bad.status).toBe(400);
  });
});
