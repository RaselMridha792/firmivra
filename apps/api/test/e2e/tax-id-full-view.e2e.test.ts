// End-to-end: Tax Returns F31/F32 (Octavia's answer, Dec 16). The Owner, an Admin and a Tax
// Preparer may see a client's full SSN or EIN, and a business return's own EIN, one view at a
// time; each view is audited with the field only, never the number. Every other role gets 403
// TAX_ID_FULL_VIEW_DENIED (audited as access.denied) and keeps seeing the last 4 only. Out of
// reach is 404 as on a read; nothing on file is 404; the answer is never cached.
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope, type TxClient } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { ClientRecord, RevealedTaxId, TaxReturnDetail } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { jsonWithoutIds } from '../without-ids.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `taxid-${key}-${run}@taxid.test` });

/** Firm A's members by role, and firm B's Owner. */
const ALLOWED = ['OWNER', 'ADMIN', 'TAX_PREPARER'] as const;
const DENIED = [
  'MANAGER',
  'STAFF',
  'BOOKKEEPER',
  'CLIENT_SUPPORT',
  'BUSINESS_CONSULTANT',
  'READ_ONLY',
] as const;
type Role = (typeof ALLOWED)[number] | (typeof DENIED)[number];
const members = Object.fromEntries(
  [...ALLOWED, ...DENIED].map((role) => [role, person(role.toLowerCase())]),
) as Record<Role, { id: string; email: string }>;
const ownerB = person('owner-b');
const firms = {} as Record<'a' | 'b', string>;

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
  method: 'get' | 'post' | 'put',
  path: string,
  who: { email: string },
  body?: object,
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', firms[firm])
    .set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}

const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);

async function asOwner<T>(
  scope: Parameters<typeof runInScope>[1],
  work: (tx: TxClient) => Promise<T>,
): Promise<T> {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(owner, scope, work);
  } finally {
    await owner.$disconnect();
  }
}
const inFirmA = <T>(work: (tx: TxClient) => Promise<T>) =>
  asOwner({ kind: 'business', businessId: firms.a }, work);

/** A client of firm A, assigned to `assignee`, with its SSN or EIN saved through the API. */
async function clientWith(
  label: string,
  assignee: { id: string } | null,
  numbers: { ssn?: string; ein?: string },
  accountType: 'INDIVIDUAL' | 'BUSINESS' = 'INDIVIDUAL',
): Promise<string> {
  const id = await inFirmA(async (tx) => {
    const c = await tx.client.create({
      data: {
        businessId: firms.a,
        displayName: `Fake ${label} ${run}`,
        accountType,
        assignedUserId: assignee?.id ?? null,
      },
    });
    return c.id;
  });
  if (numbers.ssn || numbers.ein) {
    const res = await call('put', `/clients/${id}/profile`, members.OWNER, numbers);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }
  return id;
}

const auditRows = (action: string, entityId?: string) =>
  inFirmA((tx) =>
    tx.auditLog.findMany({
      where: { businessId: firms.a, action, ...(entityId ? { entityId } : {}) },
      select: { actorUserId: true, entityId: true, metadata: true },
    }),
  );

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of [...Object.entries(members), ['ownerB', ownerB] as const]) {
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool: 'STAFF', email: p.email, name: `Fake ${key}` },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `taxid-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: slug, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [role, p] of Object.entries(members) as [Role, { id: string }][]) {
    await inFirmA((tx) =>
      tx.membership.create({
        data: { businessId: firms.a, userId: p.id, role, status: 'ACTIVE' },
      }),
    );
  }
  await asOwner({ kind: 'business', businessId: firms.b }, (tx) =>
    tx.membership.create({
      data: { businessId: firms.b, userId: ownerB.id, role: 'OWNER', status: 'ACTIVE' },
    }),
  );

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

describe("a client's full SSN or EIN", () => {
  it('the Owner, an Admin and a Tax Preparer see it, each view audited without the number', async () => {
    for (const [i, role] of ALLOWED.entries()) {
      const who = members[role];
      const ssn = `90000${String(1000 + i)}`;
      // Their own client: a Tax Preparer reaches only the clients assigned to them.
      const id = await clientWith(`allowed ${role}`, who, { ssn });

      const record = ClientRecord.parse((await call('get', `/clients/${id}`, who)).body);
      expect(record.taxIdFullViewAllowed).toBe(true);
      expect(record.profile.ssnLast4).toBe(ssn.slice(-4));
      expect(JSON.stringify(record)).not.toContain(ssn);

      const res = await call('post', `/clients/${id}/tax-ids/reveal`, who, { field: 'ssn' });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(RevealedTaxId.parse(res.body)).toEqual({ field: 'ssn', value: ssn });

      const rows = await auditRows('client.tax_id_viewed', id);
      expect(rows).toEqual([{ actorUserId: who.id, entityId: id, metadata: { field: 'ssn' } }]);
      expect(jsonWithoutIds(rows)).not.toContain(ssn.slice(-4));
    }
  });

  it('an EIN too, by its own field', async () => {
    const ein = '910004321';
    const id = await clientWith('business', null, { ein }, 'BUSINESS');
    const res = await call('post', `/clients/${id}/tax-ids/reveal`, members.ADMIN, {
      field: 'ein',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ field: 'ein', value: ein });
    // The same client has no SSN on file: 404, nothing audited for it.
    expectError(
      await call('post', `/clients/${id}/tax-ids/reveal`, members.ADMIN, { field: 'ssn' }),
      404,
      'NOT_FOUND',
    );
    const rows = await auditRows('client.tax_id_viewed', id);
    expect(rows.map((r) => r.metadata)).toEqual([{ field: 'ein' }]);
  });

  it('every other role gets 403, sees the last 4 only, and the refusal is audited', async () => {
    for (const [i, role] of DENIED.entries()) {
      const who = members[role];
      const ssn = `92000${String(1000 + i)}`;
      // Assigned to them, so they can read the client: the role alone is what refuses.
      const id = await clientWith(`denied ${role}`, who, { ssn });

      const read = await call('get', `/clients/${id}`, who);
      expect(read.status, `${role}: ${JSON.stringify(read.body)}`).toBe(200);
      const record = ClientRecord.parse(read.body);
      expect(record.taxIdFullViewAllowed, role).toBe(false);
      expect(record.profile.ssnLast4).toBe(ssn.slice(-4));
      expect(JSON.stringify(read.body)).not.toContain(ssn);

      const res = await call('post', `/clients/${id}/tax-ids/reveal`, who, { field: 'ssn' });
      expect([role, res.status, codeOf(res)]).toEqual([role, 403, 'TAX_ID_FULL_VIEW_DENIED']);
      expect((res.body as { error: { message: string } }).error.message).toBe(
        'Only the Owner, an Admin or a Tax Preparer can see the full number.',
      );
      expect(JSON.stringify(res.body)).not.toContain(ssn);
      expect(await auditRows('client.tax_id_viewed', id)).toEqual([]);

      // M02b: written after the answer, so it is waited for.
      await expect
        .poll(async () =>
          (await auditRows('access.denied')).some(
            (r) =>
              r.actorUserId === who.id &&
              (r.metadata as { code?: string; category?: string }).code ===
                'TAX_ID_FULL_VIEW_DENIED' &&
              (r.metadata as { category?: string }).category === 'sensitive_data',
          ),
        )
        .toBe(true);
    }
    expect(JSON.stringify(await auditRows('access.denied'))).not.toMatch(/92000\d{4}/);
  });

  it("another firm's client and a client out of reach are 404; no number is 404", async () => {
    const ssn = '930001234';
    const id = await clientWith('reach', members.ADMIN, { ssn });
    // Firm B's Owner asking in firm B for firm A's client.
    expectError(
      await call('post', `/clients/${id}/tax-ids/reveal`, ownerB, { field: 'ssn' }, 'b'),
      404,
      'NOT_FOUND',
    );
    // A Tax Preparer reaches only the clients assigned to them.
    expectError(
      await call('post', `/clients/${id}/tax-ids/reveal`, members.TAX_PREPARER, { field: 'ssn' }),
      404,
      'NOT_FOUND',
    );
    const none = await clientWith('no ssn', null, {});
    const res = await call('post', `/clients/${none}/tax-ids/reveal`, members.OWNER, {
      field: 'ssn',
    });
    expectError(res, 404, 'NOT_FOUND');
    expect((res.body as { error: { message: string } }).error.message).toBe(
      'No SSN is on file for this client.',
    );
    expectError(
      await call('post', `/clients/${id}/tax-ids/reveal`, members.OWNER, { field: 'itin' }),
      400,
      'VALIDATION_FAILED',
    );
    expect(await auditRows('client.tax_id_viewed', id)).toEqual([]);
    expect(await auditRows('client.tax_id_viewed', none)).toEqual([]);
  });
});

describe("a business return's own EIN", () => {
  it('the Owner and its Tax Preparer see it, audited; Staff get 403; out of reach is 404', async () => {
    const ein = '940005678';
    // Assigned to Staff, prepared by the Tax Preparer, so each of them reaches the return.
    const clientId = await clientWith('business return', members.STAFF, { ein }, 'BUSINESS');
    const ids = await inFirmA(async (tx) => {
      // The database copies the business (its sealed EIN included) from the profile.
      const business = await tx.taxReturn.create({
        data: {
          businessId: firms.a,
          clientId,
          taxYear: 2024,
          filingType: 'BUSINESS',
          formType: '1120',
          preparerUserId: members.TAX_PREPARER.id,
        },
      });
      const individual = await tx.taxReturn.create({
        data: { businessId: firms.a, clientId, taxYear: 2023, filingType: 'INDIVIDUAL' },
      });
      return { business: business.id, individual: individual.id };
    });
    const path = `/tax-returns/${ids.business}/business-ein/reveal`;

    for (const role of ['OWNER', 'TAX_PREPARER'] as const) {
      const who = members[role];
      const detail = TaxReturnDetail.parse(
        (await call('get', `/tax-returns/${ids.business}`, who)).body,
      );
      expect(detail.taxIdFullViewAllowed, role).toBe(true);
      expect(detail.businessIdentity?.einLast4).toBe('5678');
      const res = await call('post', path, who);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({ field: 'ein', value: ein });
    }
    const rows = await auditRows('tax_return.business_ein_viewed', ids.business);
    expect(rows.map((r) => r.actorUserId).sort()).toEqual(
      [members.OWNER.id, members.TAX_PREPARER.id].sort(),
    );
    for (const r of rows) expect(r.metadata).toEqual({ field: 'ein' });
    expect(jsonWithoutIds(rows)).not.toContain('5678');

    const staffView = TaxReturnDetail.parse(
      (await call('get', `/tax-returns/${ids.business}`, members.STAFF)).body,
    );
    expect(staffView.taxIdFullViewAllowed).toBe(false);
    expect(JSON.stringify(staffView)).not.toContain(ein);
    const refused = await call('post', path, members.STAFF);
    expectError(refused, 403, 'TAX_ID_FULL_VIEW_DENIED');
    expect(JSON.stringify(refused.body)).not.toContain(ein);
    expect(await auditRows('tax_return.business_ein_viewed', ids.business)).toHaveLength(2);

    // Another firm's return, and an individual return (no business EIN), are 404.
    expectError(await call('post', path, ownerB, undefined, 'b'), 404, 'NOT_FOUND');
    expectError(
      await call('post', `/tax-returns/${ids.individual}/business-ein/reveal`, members.OWNER),
      404,
      'NOT_FOUND',
    );
  });
});
