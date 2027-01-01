// End-to-end: R55 step 1, the firm's Services & Pricing catalog (contract in
// packages/types/src/services-pricing): services, categories, packages (Package Builder),
// promotions and the summary. Everyone at the firm reads; Owner and Admin change. Firm B can
// never read or change firm A's services, packages, categories or promotions, and every change
// writes an audit row.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { DOCUMENT_STORAGE } from '../../src/storage/document-storage.js';
import type { z } from 'zod';
import {
  BusinessEntity,
  BusinessEntityList,
  CatalogService,
  CatalogServicePage,
  CatalogSummary,
  OkResponse,
  PackagePricing,
  Promotion,
  PromotionCodeCheck,
  PromotionList,
  ServiceCategory,
  ServiceCategoryList,
  ServicePackage,
  ServicePackageList,
  ServicePackageUsage,
  ServiceUsage,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r55c-${key}-${run}@r55.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  staffA: person('staff-a'),
  clientA: person('client-a'),
  ownerB: person('owner-b'),
};
type Who = { email: string };
const ids = { firmA: '', firmB: '', slugA: '', slugB: '' };
const logoObjects = new Map<string, Uint8Array>();

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
/** A new viewer IP per call, so no test meets the per-IP rate limit. */
const viewer = () => {
  viewers += 1;
  return `198.52.${Math.floor(viewers / 250)}.${(viewers % 250) + 1}, 10.0.0.5`;
};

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
  method: 'get' | 'post' | 'patch' | 'put' | 'delete',
  path: string,
  who: Who | undefined,
  body?: object,
  businessId = ids.firmA,
): Promise<Response> {
  let req = request(app.getHttpServer())
    [method](`/api/v1/business/catalog${path}`)
    .set('x-business-id', businessId)
    .set('x-forwarded-for', viewer());
  if (who) req = req.set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}

async function entityCall(
  method: 'get' | 'post' | 'patch' | 'delete',
  path: string,
  who: Who | undefined,
  body?: object,
  businessId = ids.firmA,
): Promise<Response> {
  let req = request(app.getHttpServer())
    [method](`/api/v1/business/entities${path}`)
    .set('x-business-id', businessId)
    .set('x-forwarded-for', viewer());
  if (who) req = req.set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}

const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);

/** Parses with the contract and refuses anything the response has beyond it. */
function exact<S extends z.ZodType>(schema: S, res: Response, status = 200): z.output<S> {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  const parsed = schema.parse(res.body);
  expect(parsed).toEqual(res.body);
  return parsed;
}

async function asOwner<T>(
  businessId: string,
  work: Parameters<typeof runInScope<T>>[2],
): Promise<T> {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(owner, { kind: 'business', businessId }, work);
  } finally {
    await owner.$disconnect();
  }
}

async function asApp<T>(businessId: string, work: Parameters<typeof runInScope<T>>[2]): Promise<T> {
  const client = createPrismaClient(fx.appUrl, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(client, { kind: 'business', businessId }, work);
  } finally {
    await client.$disconnect();
  }
}

const auditActions = (entityId: string) =>
  asOwner(ids.firmA, async (tx) =>
    (await tx.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: 'asc' } })).map(
      (r) => r.action,
    ),
  );

let n = 0;
const name = (what: string) => `Fake ${what} ${run} ${(n += 1)}`;
const mkCategory = async (body: object = {}, who: Who = people.ownerA, firm = ids.firmA) =>
  exact(
    ServiceCategory,
    await call('post', '/categories', who, { name: name('category'), ...body }, firm),
    201,
  );
const mkService = async (categoryId: string, body: object = {}, firm = ids.firmA) =>
  exact(
    CatalogService,
    await call(
      'post',
      '/services',
      firm === ids.firmA ? people.ownerA : people.ownerB,
      {
        name: name('service'),
        categoryId,
        shortDescription: 'A fake service',
        pricingType: 'FIXED',
        basePriceCents: 10_000,
        activate: true,
        ...body,
      },
      firm,
    ),
    201,
  );
const mkPackage = async (categoryId: string, serviceIds: string[], body: object = {}) =>
  exact(
    ServicePackage,
    await call('post', '/packages', people.ownerA, {
      name: name('package'),
      categoryId,
      shortDescription: 'A fake package',
      services: serviceIds.map((serviceId) => ({ serviceId, included: true })),
      packagePriceCents: 15_000,
      activate: true,
      ...body,
    }),
    201,
  );

beforeAll(async () => {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: key === 'clientA' ? 'CLIENT' : 'STAFF',
          email: p.email,
          name: `Fake R55 ${key}`,
        },
      });
    }
    for (const key of ['firmA', 'firmB'] as const) {
      const slug = `r55c-${key.toLowerCase()}-${run}`;
      if (key === 'firmA') ids.slugA = slug;
      else ids.slugB = slug;
      ids[key] = (
        await tx.business.create({
          data: { slug, name: slug, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  const members = [
    [ids.firmA, people.ownerA.id, 'OWNER'],
    [ids.firmA, people.adminA.id, 'ADMIN'],
    [ids.firmA, people.staffA.id, 'STAFF'],
    [ids.firmB, people.ownerB.id, 'OWNER'],
  ] as const;
  for (const [businessId, userId, role] of members) {
    await runInScope(owner, { kind: 'business', businessId }, (tx) =>
      tx.membership.create({ data: { businessId, userId, role, status: 'ACTIVE' } }),
    );
  }
  await runInScope(owner, { kind: 'business', businessId: ids.firmA }, (tx) =>
    tx.clientAccount.create({
      data: {
        businessId: ids.firmA,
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
  })
    .overrideProvider(DOCUMENT_STORAGE)
    .useValue({ read: async (key: string) => logoObjects.get(key) ?? null })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app.close();
});

describe('who may do what', () => {
  it('staff read; only Owner and Admin change; clients 403; strangers 404; signed out 401', async () => {
    const cat = await mkCategory();
    expect((await call('get', '/summary', people.staffA)).status).toBe(200);
    expect((await call('get', '/services', people.staffA)).status).toBe(200);
    expect((await call('get', '/categories', people.staffA)).status).toBe(200);
    expect((await call('get', '/packages', people.staffA)).status).toBe(200);
    expect((await call('get', '/promotions', people.staffA)).status).toBe(200);

    const body = {
      name: name('service'),
      categoryId: cat.id,
      shortDescription: 'x',
      pricingType: 'CUSTOM_QUOTE',
    };
    expectError(await call('post', '/services', people.staffA, body), 403, 'FORBIDDEN');
    expectError(await call('post', '/categories', people.staffA, { name: 'X' }), 403, 'FORBIDDEN');
    expectError(await call('post', '/promotions', people.staffA, {}), 403, 'FORBIDDEN');
    expect((await call('get', '/summary', people.clientA)).status).toBe(403);
    expectError(await call('get', '/summary', people.ownerB), 404, 'NOT_FOUND');
    expect((await call('get', '/summary', undefined)).status).toBe(401);
    expect((await call('post', '/services', people.adminA, body)).status).toBe(201);
  });
});

describe('categories', () => {
  it('creates, lists with service counts, updates, reorders, merges and deletes', async () => {
    const a = await mkCategory({ tone: 'info', icon: 'calculator', description: 'Taxes' });
    const b = await mkCategory({ tone: 'purple' });
    const c = await mkCategory();
    expect(a).toMatchObject({
      tone: 'info',
      icon: 'calculator',
      status: 'ACTIVE',
      serviceCount: 0,
    });
    expect(b.sortOrder).toBe(a.sortOrder + 1);

    expectError(
      await call('post', '/categories', people.ownerA, { name: a.name.toUpperCase() }),
      409,
      'DUPLICATE_NAME',
    );
    expectError(
      await call('post', '/categories', people.ownerA, { name: 'X', businessId: ids.firmB }),
      400,
      'VALIDATION_FAILED',
    );

    const renamed = exact(
      ServiceCategory,
      await call('put', `/categories/${a.id}`, people.ownerA, {
        name: name('renamed'),
        tone: null,
      }),
    );
    expect(renamed).toMatchObject({ tone: null, icon: 'calculator', description: 'Taxes' });

    const all = exact(ServiceCategoryList, await call('get', '/categories', people.staffA)).items;
    const order = [c.id, ...all.filter((x) => x.id !== c.id).map((x) => x.id)];
    const reordered = exact(
      ServiceCategoryList,
      await call('put', '/categories/order', people.ownerA, { ids: order }),
    ).items;
    expect(reordered.map((x) => x.id)).toEqual(order);
    expect(reordered[0]?.sortOrder).toBe(0);
    // A partial list puts those first; the rest follow in their order. A stranger or a repeat is refused.
    const partial = exact(
      ServiceCategoryList,
      await call('put', '/categories/order', people.ownerA, { ids: [b.id] }),
    ).items;
    expect(partial[0]?.id).toBe(b.id);
    expect(partial.map((x) => x.sortOrder)).toEqual(partial.map((_, i) => i));
    for (const bad of [[randomUUID()], [b.id, b.id]]) {
      expectError(
        await call('put', '/categories/order', people.ownerA, { ids: bad }),
        400,
        'VALIDATION_FAILED',
      );
    }

    // Merge b into c: b's services move and b becomes inactive; the answer is the target.
    const svc = await mkService(b.id);
    const merged = exact(
      ServiceCategory,
      await call('post', `/categories/${b.id}/merge`, people.ownerA, { intoId: c.id }),
    );
    expect(merged).toMatchObject({ id: c.id, serviceCount: 1 });
    expect((await call('get', `/services/${svc.id}`, people.ownerA)).body).toMatchObject({
      category: { id: c.id },
    });
    const inactive = exact(
      ServiceCategoryList,
      await call('get', '/categories', people.ownerA),
    ).items.find((x) => x.id === b.id);
    expect(inactive?.status).toBe('INACTIVE');
    expectError(
      await call('post', `/categories/${c.id}/merge`, people.ownerA, { intoId: b.id }),
      409,
      'CATEGORY_INACTIVE',
    );
    expectError(
      await call('post', `/services`, people.ownerA, {
        name: name('service'),
        categoryId: b.id,
        shortDescription: 'x',
        pricingType: 'CUSTOM_QUOTE',
      }),
      409,
      'CATEGORY_INACTIVE',
    );

    // Delete: one in use is refused, an unused one goes.
    expectError(await call('delete', `/categories/${c.id}`, people.ownerA), 409, 'IN_USE');
    const unused = await mkCategory();
    exact(OkResponse, await call('delete', `/categories/${unused.id}`, people.ownerA));
    expectError(await call('delete', `/categories/${unused.id}`, people.ownerA), 404, 'NOT_FOUND');
    expect(await auditActions(c.id)).toContain('catalog.category.created');
  });
});

describe('services', () => {
  it('saves a draft, activates it, checks what activation needs and keeps names unique', async () => {
    const cat = await mkCategory();
    const draft = await mkService(cat.id, { activate: false, pricingType: 'CUSTOM_QUOTE' });
    expect(draft).toMatchObject({
      status: 'DRAFT',
      kind: 'OTHER',
      basePriceCents: null,
      totalPriceCents: null,
      price: { type: 'CUSTOM_QUOTE', amountCents: null },
      updatedBy: 'Fake R55 ownerA',
    });

    // A quote needs no price; switching to FIXED without one cannot activate.
    const fixed = exact(
      CatalogService,
      await call('patch', `/services/${draft.id}`, people.ownerA, {
        version: draft.version,
        pricingType: 'FIXED',
        basePriceCents: 5_000,
      }),
    );
    expect(fixed.price).toEqual({ type: 'FIXED', amountCents: 5_000, frequency: null });
    const activated = exact(
      CatalogService,
      await call('post', `/services/${draft.id}/activate`, people.ownerA),
    );
    expect(activated.status).toBe('ACTIVE');

    const noPrice = await mkService(cat.id, { activate: false, pricingType: 'CUSTOM_QUOTE' });
    // Move it to a priced type with the DB column empty by writing it directly.
    await asOwner(ids.firmA, (tx) =>
      tx.service.update({ where: { id: noPrice.id }, data: { pricingType: 'FIXED' } }),
    );
    expectError(
      await call('post', `/services/${noPrice.id}/activate`, people.ownerA),
      400,
      'ACTIVATION_INCOMPLETE',
    );

    expectError(
      await call('post', '/services', people.ownerA, {
        name: draft.name.toLowerCase(),
        categoryId: cat.id,
        shortDescription: 'x',
        pricingType: 'CUSTOM_QUOTE',
      }),
      409,
      'DUPLICATE_NAME',
    );
    expectError(
      await call('post', '/services', people.ownerA, {
        name: name('service'),
        categoryId: cat.id,
        shortDescription: 'x',
        pricingType: 'FIXED',
        activate: true,
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('post', '/services', people.ownerA, {
        name: name('service'),
        categoryId: randomUUID(),
        shortDescription: 'x',
        pricingType: 'CUSTOM_QUOTE',
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(await call('get', `/services/not-an-id`, people.ownerA), 400, 'VALIDATION_FAILED');
    expect(await auditActions(draft.id)).toEqual([
      'catalog.service.created',
      'catalog.service.updated',
      'catalog.service.activated',
    ]);
  });

  it('S2: a draft keeps unfinished work; Save & Activate and Activate need it all', async () => {
    const cat = await mkCategory();
    // Only a name and a pricing type: no category, short description or price.
    const draft = exact(
      CatalogService,
      await call('post', '/services', people.ownerA, {
        name: name('draft'),
        categoryId: '',
        shortDescription: '',
        pricingType: 'FIXED',
        basePriceCents: null,
      }),
      201,
    );
    expect(draft).toMatchObject({ status: 'DRAFT', category: null, shortDescription: null });
    // Save & Activate names every missing field.
    const refused = await call('post', '/services', people.ownerA, {
      name: name('draft'),
      pricingType: 'RECURRING',
      activate: true,
    });
    expectError(refused, 400, 'VALIDATION_FAILED');
    expect(
      (refused.body as { error: { details: { path: string }[] } }).error.details
        .map((d) => d.path)
        .sort(),
    ).toEqual(['basePriceCents', 'billingFrequency', 'categoryId', 'shortDescription']);
    expectError(
      await call('post', `/services/${draft.id}/activate`, people.ownerA),
      400,
      'ACTIVATION_INCOMPLETE',
    );
    // It is found under Drafts and All, and counted.
    const drafts = exact(
      CatalogServicePage,
      await call('get', '/services?status=draft&pageSize=100', people.staffA),
    );
    expect(drafts.items.map((i) => i.id)).toContain(draft.id);
    const all = exact(
      CatalogServicePage,
      await call('get', '/services?status=all&pageSize=100', people.staffA),
    );
    expect(all.items.map((i) => i.id)).toContain(draft.id);
    // Resumed later: the rest is filled in, then it activates.
    const resumed = exact(
      CatalogService,
      await call('patch', `/services/${draft.id}`, people.ownerA, {
        version: draft.version,
        categoryId: cat.id,
        shortDescription: 'Now complete',
        basePriceCents: 7_500,
      }),
    );
    expect(resumed).toMatchObject({ status: 'DRAFT', category: { id: cat.id } });
    // A draft may also clear them again.
    const cleared = exact(
      CatalogService,
      await call('patch', `/services/${draft.id}`, people.ownerA, {
        version: resumed.version,
        categoryId: null,
      }),
    );
    expect(cleared.category).toBeNull();
    const back = exact(
      CatalogService,
      await call('patch', `/services/${draft.id}`, people.ownerA, {
        version: cleared.version,
        categoryId: cat.id,
      }),
    );
    const live = exact(
      CatalogService,
      await call('post', `/services/${back.id}/activate`, people.ownerA),
    );
    expect(live).toMatchObject({ status: 'ACTIVE', shortDescription: 'Now complete' });
    // A duplicate stays: a draft copy, found under Drafts after a fresh read.
    const copy = exact(
      CatalogService,
      await call('post', `/services/${live.id}/duplicate`, people.ownerA),
      201,
    );
    expect(copy.status).toBe('DRAFT');
    expect(
      exact(CatalogService, await call('get', `/services/${copy.id}`, people.staffA)).status,
    ).toBe('DRAFT');
    expect(
      exact(
        CatalogServicePage,
        await call('get', '/services?status=draft&pageSize=100', people.staffA),
      ).items.map((i) => i.id),
    ).toContain(copy.id);
  });

  it('stores inclusions, line items and add-ons, and works out the total', async () => {
    const cat = await mkCategory();
    const created = await mkService(cat.id, {
      pricingType: 'RECURRING',
      billingFrequency: 'MONTHLY',
      basePriceCents: 20_000,
      included: ['Monthly reports', 'Year-end close'],
      notIncluded: ['Payroll'],
      lineItems: [
        { name: 'Setup', quantity: 1, rateCents: 5_000 },
        { name: 'Hours', quantity: 2.5, rateCents: 4_000 },
      ],
      lineItemsMode: 'ADDITIVE',
      addOns: [{ name: 'Rush', priceCents: 3_000, clientSelectable: true }],
      internalNotes: 'Staff only',
    });
    expect(created.lineItems, JSON.stringify(created.lineItems)).toHaveLength(2);
    expect(created).toMatchObject({
      included: ['Monthly reports', 'Year-end close'],
      notIncluded: ['Payroll'],
      lineItemsMode: 'ADDITIVE',
      // ADDITIVE: the base price plus the lines (20_000 + 5_000 + 10_000).
      totalPriceCents: 35_000,
      billingFrequency: 'MONTHLY',
      price: { type: 'RECURRING', amountCents: 35_000, frequency: 'MONTHLY' },
      internalNotes: 'Staff only',
    });
    expect(created.lineItems.map((l) => l.totalCents)).toEqual([5_000, 10_000]);
    expect(created.addOns[0]).toMatchObject({ name: 'Rush', status: 'ACTIVE', priceCents: 3_000 });

    // Ids keep rows; a line left out is removed; an add-on switched off stays, inactive.
    const [setup] = created.lineItems;
    const [rush] = created.addOns;
    const updated = exact(
      CatalogService,
      await call('patch', `/services/${created.id}`, people.ownerA, {
        version: created.version,
        lineItems: [{ id: setup!.id, name: 'Setup fee', quantity: 1, rateCents: 6_000 }],
        addOns: [{ id: rush!.id, name: 'Rush', priceCents: 3_000, status: 'INACTIVE' }],
        included: [],
      }),
    );
    expect(updated.lineItems).toEqual([
      expect.objectContaining({ id: setup!.id, name: 'Setup fee', totalCents: 6_000 }),
    ]);
    expect(updated.addOns[0]).toMatchObject({ id: rush!.id, status: 'INACTIVE' });
    expect(updated.included).toEqual([]);
    expect(updated.notIncluded).toEqual(['Payroll']);
    expect(updated.totalPriceCents).toBe(26_000);

    expectError(
      await call('patch', `/services/${created.id}`, people.ownerA, {
        version: updated.version,
        lineItems: [{ id: randomUUID(), name: 'Ghost', quantity: 1, rateCents: 1 }],
      }),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('S6: additive line items add to the base price everywhere; included ones never charge twice', async () => {
    const cat = await mkCategory();
    const svc = await mkService(cat.id, {
      basePriceCents: 10_050,
      lineItems: [{ name: 'Test line', quantity: 1, rateCents: 7_500 }],
      lineItemsMode: 'ADDITIVE',
    });
    // $100.50 + $75.00 = $175.50 on the service, its list row and in a package.
    expect([svc.basePriceCents, svc.totalPriceCents, svc.price.amountCents]).toEqual([
      10_050, 17_550, 17_550,
    ]);
    const listed = exact(
      CatalogServicePage,
      await call('get', `/services?search=${encodeURIComponent(svc.name)}`, people.staffA),
    );
    expect(listed.items.map((s) => [s.id, s.price.amountCents])).toEqual([[svc.id, 17_550]]);
    const pkg = await mkPackage(cat.id, [svc.id], { packagePriceCents: 15_000 });
    expect(pkg.services[0]?.individualPriceCents).toBe(17_550);
    expect(pkg.pricing).toMatchObject({
      totalSelectedCents: 17_550,
      savingsCents: 2_550,
      quoteRequired: false,
    });

    // Included in the base: the lines explain the price and are not added again.
    const included = exact(
      CatalogService,
      await call('patch', `/services/${svc.id}`, people.ownerA, {
        version: svc.version,
        lineItemsMode: 'INCLUDED',
      }),
    );
    expect([included.totalPriceCents, included.price.amountCents]).toEqual([10_050, 10_050]);
    const again = exact(ServicePackage, await call('get', `/packages/${pkg.id}`, people.staffA));
    expect([again.services[0]?.individualPriceCents, again.pricing.totalSelectedCents]).toEqual([
      10_050, 10_050,
    ]);
  });

  it('refuses a stale save, and a save that would leave a live service unsellable', async () => {
    const cat = await mkCategory();
    const s = await mkService(cat.id);
    const saved = exact(
      CatalogService,
      await call('patch', `/services/${s.id}`, people.ownerA, {
        version: s.version,
        shortDescription: 'Changed',
      }),
    );
    expect(saved.shortDescription).toBe('Changed');
    expectError(
      await call('patch', `/services/${s.id}`, people.adminA, {
        version: s.version,
        shortDescription: 'Older',
      }),
      409,
      'SAVE_CONFLICT',
    );
    expectError(
      await call('patch', `/services/${s.id}`, people.ownerA, {
        version: saved.version,
        pricingType: 'FIXED',
        basePriceCents: null,
      }),
      400,
      'ACTIVATION_INCOMPLETE',
    );
    // Nor without its category or short description (S2: only a draft may clear them).
    for (const cleared of [{ categoryId: null }, { categoryId: '' }, { shortDescription: '' }])
      expectError(
        await call('patch', `/services/${s.id}`, people.ownerA, {
          version: saved.version,
          ...cleared,
        }),
        400,
        'ACTIVATION_INCOMPLETE',
      );
    const audit = await asOwner(ids.firmA, (tx) =>
      tx.auditLog.findMany({ where: { entityId: s.id, action: 'catalog.service.updated' } }),
    );
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0]?.metadata)).not.toContain('Older');
  });

  it('Appointments Review 4 R10: Owner and Admin turn a service’s client agreement off and on; staff only read it', async () => {
    const cat = await mkCategory();
    const s = await mkService(cat.id);
    // Off by default: clients sign the agreements that apply.
    expect(s.agreementOff).toBe(false);
    const off = exact(
      CatalogService,
      await call('patch', `/services/${s.id}`, people.ownerA, {
        version: s.version,
        agreementOff: true,
      }),
    );
    expect(off.agreementOff).toBe(true);
    expect(
      exact(CatalogService, await call('get', `/services/${s.id}`, people.staffA)).agreementOff,
    ).toBe(true);
    expect(
      await asOwner(ids.firmA, (tx) =>
        tx.service.findUniqueOrThrow({ where: { id: s.id }, select: { agreementOff: true } }),
      ),
    ).toEqual({ agreementOff: true });
    // Staff may not change it (403); nothing changes.
    expectError(
      await call('patch', `/services/${s.id}`, people.staffA, {
        version: off.version,
        agreementOff: false,
      }),
      403,
      'FORBIDDEN',
    );
    const on = exact(
      CatalogService,
      await call('patch', `/services/${s.id}`, people.adminA, {
        version: off.version,
        agreementOff: false,
      }),
    );
    expect(on.agreementOff).toBe(false);
    // Each change is audited with its old and new value.
    const audit = await asOwner(ids.firmA, (tx) =>
      tx.auditLog.findMany({
        where: { entityId: s.id, action: 'catalog.service.updated' },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    );
    expect(audit).toHaveLength(2);
    expect(audit[0]?.metadata).toMatchObject({
      fields: ['agreementOff'],
      from: { agreementOff: false },
      to: { agreementOff: true },
    });
    expect(audit[1]?.metadata).toMatchObject({
      fields: ['agreementOff'],
      from: { agreementOff: true },
      to: { agreementOff: false },
    });
    // A new service can start with it off; a copy keeps it.
    const created = await mkService(cat.id, { agreementOff: true });
    expect(created.agreementOff).toBe(true);
    const copy = exact(
      CatalogService,
      await call('post', `/services/${created.id}/duplicate`, people.ownerA),
      201,
    );
    expect(copy.agreementOff).toBe(true);
    // Not a boolean: 400.
    expectError(
      await call('patch', `/services/${s.id}`, people.ownerA, {
        version: on.version,
        agreementOff: 'yes',
      }),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('lists with the Active and Inactive tabs, search, sort and pages', async () => {
    const cat = await mkCategory();
    const word = randomUUID().slice(0, 8);
    const cheap = await mkService(cat.id, { name: `Aaa ${word}`, basePriceCents: 1_000 });
    const dear = await mkService(cat.id, { name: `Bbb ${word}`, basePriceCents: 9_000 });
    const off = await mkService(cat.id, {
      name: `Ccc ${word}`,
      activate: false,
      pricingType: 'CUSTOM_QUOTE',
    });
    await call('post', `/services/${dear.id}/deactivate`, people.ownerA);

    const page = async (q: string) =>
      exact(CatalogServicePage, await call('get', `/services?search=${word}&${q}`, people.staffA));
    expect((await page('')).items.map((s) => s.id)).toEqual([cheap.id]);
    expect((await page('status=inactive')).items.map((s) => s.id)).toEqual([dear.id]);
    expect((await page('status=draft')).items.map((s) => s.id)).toEqual([off.id]);
    const all = await page('status=all&sort=price&direction=desc');
    expect(all.items.map((s) => s.id)).toEqual([dear.id, cheap.id, off.id]);
    const first = await page('status=all&pageSize=2');
    expect([first.items.length, first.total, first.page, first.pageSize]).toEqual([2, 3, 1, 2]);
    expect((await page('status=all&pageSize=2&page=2')).items.map((s) => s.id)).toEqual([off.id]);
    const byCategory = await call(
      'get',
      `/services?categoryId=${cat.id}&status=all&pageSize=100`,
      people.staffA,
    );
    expect(CatalogServicePage.parse(byCategory.body).total).toBeGreaterThanOrEqual(3);
    expectError(
      await call('get', '/services?status=bogus', people.staffA),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('duplicates, deactivates, archives and restores', async () => {
    const cat = await mkCategory();
    const s = await mkService(cat.id, {
      included: ['One'],
      addOns: [{ name: 'Extra', priceCents: 100 }],
    });
    const copy = exact(
      CatalogService,
      await call('post', `/services/${s.id}/duplicate`, people.ownerA),
      201,
    );
    expect(copy).toMatchObject({ name: `${s.name} (Copy)`, status: 'DRAFT', included: ['One'] });
    expect(copy.id).not.toBe(s.id);
    expect(copy.addOns.map((a) => a.name)).toEqual(['Extra']);
    const second = exact(
      CatalogService,
      await call('post', `/services/${s.id}/duplicate`, people.ownerA),
      201,
    );
    expect(second.name).toBe(`${s.name} (Copy) 2`);

    const off = exact(
      CatalogService,
      await call('post', `/services/${s.id}/deactivate`, people.ownerA),
    );
    expect(off.status).toBe('INACTIVE');
    const archived = exact(
      CatalogService,
      await call('post', `/services/${s.id}/archive`, people.ownerA),
    );
    expect(archived.status).toBe('ARCHIVED');
    // Repeating changes nothing and writes no second audit row.
    await call('post', `/services/${s.id}/archive`, people.ownerA);
    expect((await auditActions(s.id)).filter((a) => a === 'catalog.service.archived')).toHaveLength(
      1,
    );
    const listed = exact(
      CatalogServicePage,
      await call(
        'get',
        `/services?status=archived&search=${encodeURIComponent(s.name)}`,
        people.staffA,
      ),
    );
    expect(listed.items.map((x) => x.id)).toEqual([s.id]);
    // Activating an archived service restores it.
    const back = exact(
      CatalogService,
      await call('post', `/services/${s.id}/activate`, people.ownerA),
    );
    expect(back.status).toBe('ACTIVE');
  });

  it('shows usage and deletes only a service that was never used', async () => {
    const cat = await mkCategory();
    const unused = await mkService(cat.id, { addOns: [{ name: 'Extra', priceCents: 100 }] });
    const used = await mkService(cat.id);
    await mkPackage(cat.id, [used.id]);

    const usage = exact(
      ServiceUsage,
      await call('get', `/services/${used.id}/usage`, people.staffA),
    );
    expect(usage).toMatchObject({ activeEngagements: 0, openInvoices: 0, deletable: false });
    expect(usage.packages).toHaveLength(1);
    expect(
      exact(ServiceUsage, await call('get', `/services/${unused.id}/usage`, people.staffA))
        .deletable,
    ).toBe(true);

    expectError(await call('delete', `/services/${used.id}`, people.ownerA), 409, 'IN_USE');
    // The refused delete rolled back everything: the service is whole.
    expect((await call('get', `/services/${used.id}`, people.ownerA)).status).toBe(200);
    exact(OkResponse, await call('delete', `/services/${unused.id}`, people.ownerA));
    expectError(await call('get', `/services/${unused.id}`, people.ownerA), 404, 'NOT_FOUND');
  });
});

describe('packages', () => {
  it('builds a package, works out the pricing and keeps it sellable', async () => {
    const cat = await mkCategory();
    const s1 = await mkService(cat.id, { basePriceCents: 10_000 });
    const s2 = await mkService(cat.id, { basePriceCents: 8_000 });
    const quote = await mkService(cat.id, { pricingType: 'CUSTOM_QUOTE' });

    const pkg = await mkPackage(cat.id, [s1.id, s2.id], {
      packagePriceCents: 15_000,
      addOns: [{ name: 'Rush', priceCents: 2_000 }],
    });
    const usage = exact(
      ServicePackageUsage,
      await call('get', `/packages/${pkg.id}/usage`, people.staffA),
    );
    expect(usage.services.map((service) => service.id)).toEqual([s1.id, s2.id]);
    expect(usage).toMatchObject({
      bookingTypeName: null,
      upcomingAppointments: 0,
      appointmentTimes: [],
      automations: 0,
      automationNames: [],
    });
    expect(pkg).toMatchObject({
      status: 'ACTIVE',
      serviceCount: 2,
      packagePriceCents: 15_000,
      savingsCents: 3_000,
      pricing: {
        totalSelectedCents: 18_000,
        savingsCents: 3_000,
        savingsPercent: 16.67,
        variablePrice: false,
      },
    });
    expect(pkg.services.map((s) => s.serviceId)).toEqual([s1.id, s2.id]);
    expect(pkg.addOns).toEqual([expect.objectContaining({ name: 'Rush', offered: true })]);

    // A percentage discount works out the price when none is given.
    const discounted = await mkPackage(cat.id, [s1.id, s2.id], {
      packagePriceCents: null,
      discountType: 'PERCENTAGE',
      discountValue: 2_000,
    });
    expect(discounted.pricing).toMatchObject({
      packagePriceCents: 14_400,
      discountType: 'PERCENTAGE',
      discountValue: 2_000,
      savingsCents: 3_600,
    });

    // The panel for unsaved values: a quote-required service leaves no total and no savings.
    const panel = exact(
      PackagePricing,
      await call('post', '/packages/pricing', people.staffA, {
        services: [
          { serviceId: s1.id, included: true },
          { serviceId: quote.id, included: true },
        ],
        packagePriceCents: 9_000,
        discountType: 'NONE',
        discountValue: null,
      }),
    );
    expect(panel).toMatchObject({
      totalSelectedCents: null,
      packagePriceCents: 9_000,
      variablePrice: true,
      quoteRequired: true,
      savingsCents: null,
    });
    // R2: the panel reports a discount that cannot work, so the form keeps its totals and shows
    // the error on the field; saving it is refused (below).
    expect(
      exact(
        PackagePricing,
        await call('post', '/packages/pricing', people.ownerA, {
          services: [{ serviceId: s1.id, included: true }],
          packagePriceCents: null,
          discountType: 'FIXED',
          discountValue: 99_999,
        }),
      ),
    ).toMatchObject({
      totalSelectedCents: 10_000,
      packagePriceCents: null,
      discountProblem: 'MORE_THAN_TOTAL',
    });

    expectError(
      await call('post', '/packages', people.ownerA, {
        name: pkg.name.toUpperCase(),
        categoryId: cat.id,
        shortDescription: 'x',
      }),
      409,
      'DUPLICATE_NAME',
    );
    expectError(
      await call('post', '/packages', people.ownerA, {
        name: name('package'),
        categoryId: cat.id,
        shortDescription: 'x',
        activate: true,
        services: [{ serviceId: s1.id, included: true }],
      }),
      400,
      'ACTIVATION_INCOMPLETE',
    );
    const list = exact(ServicePackageList, await call('get', '/packages', people.staffA)).items;
    expect(list.map((p) => p.id)).toEqual(expect.arrayContaining([pkg.id, discounted.id]));
    exact(ServicePackage, await call('get', `/packages/${pkg.id}`, people.staffA));
  });

  it('R1-R3: a discount that cannot work is refused with nothing stored; a stored one never stops a read', async () => {
    const cat = await mkCategory();
    const s1 = await mkService(cat.id, { basePriceCents: 20_000 });
    const patch = (id: string, body: object) =>
      call('patch', `/packages/${id}`, people.ownerA, body);
    const detailsOf = (res: { body: unknown }) =>
      (res.body as { error: { details?: { path: string }[] } }).error.details?.map((d) => d.path);

    // A $200 draft with no discount: a $250 fixed discount is refused and the draft is unchanged.
    const draft = await mkPackage(cat.id, [s1.id], { packagePriceCents: 20_000, activate: false });
    const tooMuch = await patch(draft.id, {
      version: draft.version,
      discountType: 'FIXED',
      discountValue: 25_000,
    });
    expectError(tooMuch, 400, 'INVALID_DISCOUNT');
    expect(detailsOf(tooMuch)).toEqual(['discountValue']);
    const kept = exact(ServicePackage, await call('get', `/packages/${draft.id}`, people.staffA));
    expect([kept.version, kept.status, kept.packagePriceCents, kept.pricing.discountType]).toEqual([
      draft.version,
      'DRAFT',
      20_000,
      'NONE',
    ]);
    // 101% and -1 are refused on the field, never a server error; with the type stored too.
    for (const body of [
      { discountType: 'PERCENTAGE', discountValue: 10_100 },
      { discountType: 'FIXED', discountValue: -1 },
    ]) {
      const res = await patch(draft.id, { version: draft.version, ...body });
      expectError(res, 400, 'VALIDATION_FAILED');
      expect(detailsOf(res)).toEqual(['discountValue']);
    }
    const percent = exact(
      ServicePackage,
      await patch(draft.id, {
        version: draft.version,
        packagePriceCents: null,
        discountType: 'PERCENTAGE',
        discountValue: 1_000,
      }),
    );
    expectError(
      await patch(draft.id, { version: percent.version, discountValue: 10_100 }),
      400,
      'INVALID_DISCOUNT',
    );

    // Create too: a draft with a discount that cannot work is not stored.
    const lost = name('package');
    expectError(
      await call('post', '/packages', people.ownerA, {
        name: lost,
        categoryId: cat.id,
        shortDescription: 'x',
        services: [{ serviceId: s1.id, included: true }],
        packagePriceCents: null,
        discountType: 'FIXED',
        discountValue: 25_000,
      }),
      400,
      'INVALID_DISCOUNT',
    );
    const all = async () =>
      exact(ServicePackageList, await call('get', '/packages?status=all', people.staffA)).items;
    expect((await all()).some((p) => p.name === lost)).toBe(false);

    // R3: 100% and the whole total are allowed: a $0 package.
    const free = await mkPackage(cat.id, [s1.id], {
      packagePriceCents: null,
      discountType: 'FIXED',
      discountValue: 20_000,
    });
    expect([free.status, free.packagePriceCents, free.pricing.priceFrom]).toEqual([
      'ACTIVE',
      0,
      'DISCOUNT',
    ]);

    // Q1: a typed price wins; the discount beside it changes nothing.
    const typed = await mkPackage(cat.id, [s1.id], {
      packagePriceCents: 8_000,
      discountType: 'PERCENTAGE',
      discountValue: 1_000,
      activate: false,
    });
    expect(typed.pricing).toMatchObject({
      packagePriceCents: 8_000,
      priceFrom: 'TYPED',
      savingsCents: 12_000,
    });

    // R1: a discount stored before saves checked it (or whose services now cost less) is
    // reported, and the package, the list and the public page still load.
    const bad = await mkPackage(cat.id, [s1.id], {
      packagePriceCents: null,
      discountType: 'FIXED',
      discountValue: 5_000,
      activate: false,
    });
    await asOwner(ids.firmA, (tx) =>
      tx.servicePackage.update({ where: { id: bad.id }, data: { discountCents: 30_000 } }),
    );
    const read = exact(ServicePackage, await call('get', `/packages/${bad.id}`, people.staffA));
    expect(read.pricing).toMatchObject({
      discountProblem: 'MORE_THAN_TOTAL',
      packagePriceCents: null,
      savingsCents: null,
    });
    expect((await all()).map((p) => p.id)).toEqual(expect.arrayContaining([bad.id, draft.id]));
    // Its next save has to fix the discount; one that does is stored.
    expectError(
      await patch(bad.id, { version: read.version, name: name('package') }),
      400,
      'INVALID_DISCOUNT',
    );
    const mended = exact(
      ServicePackage,
      await patch(bad.id, {
        version: read.version,
        packagePriceCents: 18_000,
        discountType: 'NONE',
        discountValue: null,
      }),
    );
    expect(mended.pricing).toMatchObject({
      discountProblem: null,
      packagePriceCents: 18_000,
      priceFrom: 'TYPED',
    });
  });

  it('S9: a quote-required service is not counted as $0, and optional extras never count', async () => {
    const cat = await mkCategory();
    const fixedSvc = await mkService(cat.id, { basePriceCents: 10_000 });
    const quote = await mkService(cat.id, { pricingType: 'CUSTOM_QUOTE' });
    const optional = await mkService(cat.id, { basePriceCents: 15_000 });
    const services = [
      { serviceId: fixedSvc.id, included: true },
      { serviceId: quote.id, included: true },
      { serviceId: optional.id, included: false },
    ];

    // Her test package: a quote-required service and a $200 package price set by the firm.
    const pkg = await mkPackage(cat.id, [], {
      services,
      packagePriceCents: 20_000,
      addOns: [{ name: 'Extra', priceCents: 5_000 }],
    });
    expect(pkg.services.find((s) => s.serviceId === quote.id)?.individualPriceCents).toBeNull();
    expect(pkg.pricing).toEqual({
      totalSelectedCents: null,
      packagePriceCents: 20_000,
      discountType: 'NONE',
      discountValue: null,
      savingsCents: null,
      savingsPercent: null,
      variablePrice: true,
      quoteRequired: true,
      discountProblem: null,
      priceFrom: 'TYPED',
    });
    expect(pkg.savingsCents).toBeNull();

    // No price can be worked out from a discount on an unknown total, so none is offered.
    const panel = (body: object) =>
      call('post', '/packages/pricing', people.staffA, {
        services,
        packagePriceCents: null,
        discountType: 'PERCENTAGE',
        discountValue: 1_000,
        ...body,
      });
    expect(exact(PackagePricing, await panel({}))).toMatchObject({
      totalSelectedCents: null,
      packagePriceCents: null,
      quoteRequired: true,
    });
    expectError(
      await call('post', '/packages', people.ownerA, {
        name: name('package'),
        categoryId: cat.id,
        shortDescription: 'A fake package',
        services,
        packagePriceCents: null,
        discountType: 'PERCENTAGE',
        discountValue: 1_000,
        activate: true,
      }),
      400,
      'ACTIVATION_INCOMPLETE',
    );

    // Without the quote: the optional service and the add-on do not add to the total.
    const known = exact(
      PackagePricing,
      await panel({
        services: [services[0], services[2]],
        discountType: 'NONE',
        discountValue: null,
      }),
    );
    expect(known).toMatchObject({ totalSelectedCents: 10_000, quoteRequired: false });
  });

  it('R4: each service in a package says how often it bills, so it reads "per month"', async () => {
    const cat = await mkCategory();
    const monthly = await mkService(cat.id, {
      pricingType: 'RECURRING',
      billingFrequency: 'MONTHLY',
      basePriceCents: 20_000,
    });
    const fixed = await mkService(cat.id, { basePriceCents: 10_000 });
    const pkg = await mkPackage(cat.id, [monthly.id, fixed.id]);
    const read = exact(ServicePackage, await call('get', `/packages/${pkg.id}`, people.staffA));
    for (const p of [pkg, read])
      expect(p.services.map((s) => [s.serviceId, s.pricingType, s.billingFrequency])).toEqual([
        [monthly.id, 'RECURRING', 'MONTHLY'],
        [fixed.id, 'FIXED', null],
      ]);
  });

  it('flags a deactivated service, refuses to activate with it, and saves with a version', async () => {
    const cat = await mkCategory();
    const s1 = await mkService(cat.id);
    const s2 = await mkService(cat.id, { basePriceCents: 5_000 });
    const pkg = await mkPackage(cat.id, [s1.id, s2.id]);
    await call('post', `/services/${s2.id}/deactivate`, people.ownerA);

    const seen = exact(ServicePackage, await call('get', `/packages/${pkg.id}`, people.ownerA));
    expect(seen.services.find((s) => s.serviceId === s2.id)?.inactive).toBe(true);
    expect(seen.services.find((s) => s.serviceId === s1.id)?.inactive).toBe(false);

    const off = exact(
      ServicePackage,
      await call('post', `/packages/${pkg.id}/deactivate`, people.ownerA),
    );
    expect(off.status).toBe('INACTIVE');
    expectError(
      await call('post', `/packages/${pkg.id}/activate`, people.ownerA),
      409,
      'PACKAGE_HAS_INACTIVE_SERVICE',
    );
    // A service that is not active cannot be added either.
    expectError(
      await call('patch', `/packages/${pkg.id}`, people.ownerA, {
        version: off.version,
        services: [
          { serviceId: s1.id, included: true },
          { serviceId: (await mkService(cat.id, { activate: false })).id, included: true },
        ],
      }),
      409,
      'PACKAGE_HAS_INACTIVE_SERVICE',
    );

    // Replace the inactive service, then it activates.
    const fixed = exact(
      ServicePackage,
      await call('patch', `/packages/${pkg.id}`, people.ownerA, {
        version: off.version,
        services: [{ serviceId: s1.id, included: true }],
        shortDescription: 'Smaller',
        packagePriceCents: 9_000,
      }),
    );
    expect(fixed).toMatchObject({
      serviceCount: 1,
      shortDescription: 'Smaller',
      packagePriceCents: 9_000,
    });
    expectError(
      await call('patch', `/packages/${pkg.id}`, people.adminA, {
        version: off.version,
        shortDescription: 'Stale',
      }),
      409,
      'SAVE_CONFLICT',
    );
    const on = exact(
      ServicePackage,
      await call('post', `/packages/${pkg.id}/activate`, people.ownerA),
    );
    expect(on.status).toBe('ACTIVE');
    expectError(
      await call('patch', `/packages/${pkg.id}`, people.ownerA, {
        version: on.version,
        packagePriceCents: null,
      }),
      400,
      'ACTIVATION_INCOMPLETE',
    );
  });

  it('duplicates and archives', async () => {
    const cat = await mkCategory();
    const s = await mkService(cat.id);
    const pkg = await mkPackage(cat.id, [s.id], { addOns: [{ name: 'Extra', priceCents: 1 }] });
    const copy = exact(
      ServicePackage,
      await call('post', `/packages/${pkg.id}/duplicate`, people.ownerA),
      201,
    );
    expect(copy).toMatchObject({ name: `${pkg.name} (Copy)`, status: 'DRAFT', serviceCount: 1 });
    expect(copy.addOns).toHaveLength(1);
    const archived = exact(
      ServicePackage,
      await call('post', `/packages/${pkg.id}/archive`, people.ownerA),
    );
    expect(archived.status).toBe('ARCHIVED');
    const list = exact(ServicePackageList, await call('get', '/packages', people.staffA)).items;
    expect(list.map((p) => p.id)).not.toContain(pkg.id);
    expect(list.map((p) => p.id)).toContain(copy.id);

    // S4: every view reaches its packages, the archived one too, for Restore.
    const view = async (status: string) =>
      exact(
        ServicePackageList,
        await call('get', `/packages?status=${status}`, people.staffA),
      ).items.map((p) => [p.id, p.status]);
    expect(await view('archived')).toContainEqual([pkg.id, 'ARCHIVED']);
    expect(await view('archived')).not.toContainEqual([copy.id, 'DRAFT']);
    expect(await view('draft')).toContainEqual([copy.id, 'DRAFT']);
    expect(await view('draft')).not.toContainEqual([pkg.id, 'ARCHIVED']);
    expect(await view('all')).toEqual(
      expect.arrayContaining([
        [pkg.id, 'ARCHIVED'],
        [copy.id, 'DRAFT'],
      ]),
    );
    expect(await view('active')).not.toContainEqual([pkg.id, 'ARCHIVED']);
    expectError(
      await call('get', '/packages?status=gone', people.staffA),
      400,
      'VALIDATION_FAILED',
    );
    const restored = exact(
      ServicePackage,
      await call('post', `/packages/${pkg.id}/deactivate`, people.ownerA),
    );
    expect(restored.status).toBe('INACTIVE');
    expect(await view('archived')).not.toContainEqual([pkg.id, 'ARCHIVED']);
    expect(await auditActions(pkg.id)).toEqual([
      'catalog.package.created',
      'catalog.package.archived',
      'catalog.package.deactivated',
    ]);
  });
});

describe('promotions', () => {
  it('creates, lists, updates and ends; stacking and codes are checked', async () => {
    const cat = await mkCategory();
    // Today in the firm's zone (no settings row: New York), or before 5 AM UTC it starts tomorrow.
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(
      new Date(),
    );
    const farOff = '2099-01-01';
    const farEnd = '2099-12-31';
    const body = (o: object = {}) => ({
      name: name('promo'),
      discountType: 'PERCENTAGE',
      value: 1_500,
      appliesTo: 'CATEGORIES',
      targetIds: [cat.id],
      ...o,
    });

    const draft = exact(Promotion, await call('post', '/promotions', people.ownerA, body()), 201);
    expect(draft).toMatchObject({
      status: 'DRAFT',
      value: 1_500,
      targetIds: [cat.id],
      stackable: false,
      eligibility: 'ALL_CLIENTS',
      usageCount: 0,
      usageLimit: null,
    });

    const live = exact(
      Promotion,
      await call(
        'post',
        '/promotions',
        people.ownerA,
        body({
          activate: true,
          startsOn: today,
          endsOn: '2098-12-31',
          promoCode: `R55-${run.toUpperCase()}`,
        }),
      ),
      201,
    );
    expect(live.status).toBe('ACTIVE');

    // Same category, same time, neither stacks: refused, naming the other promotion on the
    // dates. A taken code is its own answer, on the code (Review Two Y3).
    const overlap = await call('post', '/promotions', people.ownerA, body({ activate: true }));
    expectError(overlap, 409, 'PROMOTION_CONFLICT');
    expect((overlap.body as { error: { details: unknown } }).error.details).toEqual([
      { path: 'startsOn', message: expect.stringContaining(`“${live.name}”`) as string },
    ]);
    const taken = await call(
      'post',
      '/promotions',
      people.ownerA,
      body({ promoCode: live.promoCode }),
    );
    expectError(taken, 409, 'PROMO_CODE_TAKEN');
    expect((taken.body as { error: { details: unknown } }).error.details).toEqual([
      { path: 'promoCode', message: expect.any(String) as string },
    ]);
    // A later window does not overlap, and shows as Scheduled.
    const scheduled = exact(
      Promotion,
      await call(
        'post',
        '/promotions',
        people.ownerA,
        body({ activate: true, startsOn: farOff, endsOn: farEnd }),
      ),
      201,
    );
    expect(scheduled.status).toBe('SCHEDULED');
    const expired = exact(
      Promotion,
      await call(
        'post',
        '/promotions',
        people.ownerA,
        body({ activate: true, startsOn: '2020-01-01', endsOn: '2020-01-31' }),
      ),
      201,
    );
    expect(expired.status).toBe('EXPIRED');

    const fixed = exact(
      Promotion,
      await call('put', `/promotions/${draft.id}`, people.ownerA, {
        name: draft.name,
        discountType: 'FIXED',
        value: 2_500,
        appliesTo: 'ALL',
        stackable: true,
      }),
    );
    expect(fixed).toMatchObject({
      discountType: 'FIXED',
      value: 2_500,
      appliesTo: 'ALL',
      targetIds: [],
      stackable: true,
    });
    // Saving without `activate` leaves a live promotion live.
    const kept = exact(
      Promotion,
      await call('put', `/promotions/${live.id}`, people.ownerA, {
        name: live.name,
        discountType: 'PERCENTAGE',
        value: 500,
        appliesTo: 'CATEGORIES',
        targetIds: [cat.id],
        startsOn: today,
        endsOn: '2098-12-31',
        promoCode: live.promoCode,
      }),
    );
    expect(kept).toMatchObject({ status: 'ACTIVE', value: 500 });

    const ended = exact(Promotion, await call('post', `/promotions/${live.id}/end`, people.ownerA));
    expect(ended.status).toBe('INACTIVE');
    exact(Promotion, await call('post', `/promotions/${live.id}/end`, people.ownerA));
    const list = exact(PromotionList, await call('get', '/promotions', people.staffA)).items;
    expect(list.map((p) => p.id)).toEqual(
      expect.arrayContaining([draft.id, live.id, scheduled.id]),
    );
    expect(
      (await auditActions(live.id)).filter((a) => a === 'catalog.promotion.ended'),
    ).toHaveLength(1);

    for (const bad of [
      body({ value: 10_001 }),
      body({ targetIds: [] }),
      body({ startsOn: '2030-02-01', endsOn: '2030-01-01' }),
      body({ promoCode: 'bad code' }),
      body({ usageLimit: 0 }),
      body({ usageLimit: 1.5 }),
    ]) {
      expectError(await call('post', '/promotions', people.ownerA, bad), 400, 'VALIDATION_FAILED');
    }
    expectError(
      await call('post', '/promotions', people.ownerA, body({ targetIds: [randomUUID()] })),
      400,
      'VALIDATION_FAILED',
    );
  });
});

describe('summary', () => {
  it('counts the firm’s own services, categories, packages and promotions', async () => {
    expect(
      exact(CatalogSummary, await call('get', '/summary', people.ownerB, undefined, ids.firmB))
        .total,
    ).toBe(0);
    const cat = await mkCategory({}, people.ownerB, ids.firmB);
    await mkService(cat.id, {}, ids.firmB);
    await mkService(cat.id, { activate: false }, ids.firmB);
    const summary = exact(
      CatalogSummary,
      await call('get', '/summary', people.ownerB, undefined, ids.firmB),
    );
    expect(summary).toEqual({
      total: 2,
      active: 1,
      inactive: 0,
      draft: 1,
      categories: 1,
      activePromotions: 0,
      packages: 0,
    });
  });
});

// After `summary`: it makes a firm B service, and the summary counts firm B from empty.
describe('Check a Code (R9/R13)', () => {
  it('answers for a service or package today, with the one reason a code does not apply', async () => {
    const cat = await mkCategory();
    const other = await mkCategory();
    const svc = await mkService(cat.id, { basePriceCents: 20_000 });
    const pkg = await mkPackage(cat.id, [svc.id], { packagePriceCents: 15_000 });
    const RUN = run.toUpperCase();
    const mk = async (o: object) =>
      exact(
        Promotion,
        await call('post', '/promotions', people.ownerA, {
          name: name('promo'),
          discountType: 'PERCENTAGE',
          value: 1_000,
          appliesTo: 'SERVICES',
          targetIds: [svc.id],
          ...o,
        }),
        201,
      );
    // Live ones on the same service both stack (the activation check allows no other overlap).
    const ok = await mk({ promoCode: `OK-${RUN}`, activate: true, stackable: true });
    await mk({ promoCode: `DRAFT-${RUN}` });
    await mk({
      promoCode: `OLD-${RUN}`,
      activate: true,
      stackable: true,
      startsOn: '2020-01-01',
      endsOn: '2020-01-31',
    });
    await mk({
      promoCode: `SOON-${RUN}`,
      activate: true,
      stackable: true,
      startsOn: '2099-01-01',
      endsOn: '2099-01-31',
    });
    await mk({
      promoCode: `CAT-${RUN}`,
      appliesTo: 'CATEGORIES',
      targetIds: [other.id],
      activate: true,
    });
    await mk({
      promoCode: `PKG-${RUN}`,
      appliesTo: 'PACKAGES',
      targetIds: [pkg.id],
      activate: true,
    });

    const check = async (
      code: string,
      itemType: 'SERVICE' | 'PACKAGE' = 'SERVICE',
      itemId = svc.id,
    ) =>
      exact(
        PromotionCodeCheck,
        await call('post', '/promotions/check', people.staffA, { code, itemType, itemId }),
      );
    // Codes are matched in capitals, whatever is typed.
    expect(await check(`ok-${RUN}`.toLowerCase())).toEqual({
      result: 'APPLIES',
      promotion: {
        id: ok.id,
        name: ok.name,
        startsOn: null,
        endsOn: null,
        eligibility: 'ALL_CLIENTS',
        usageLimit: null,
        startsAt: null,
        endsAt: null,
      },
      // The firm's zone, so a start or an end is read with its time (Review 3 R13).
      timeZone: expect.any(String),
      priceCents: 20_000,
      discountCents: 2_000,
      conflict: null,
      scope: [],
    });
    expect(await check(`NOPE-${RUN}`)).toMatchObject({
      result: 'UNKNOWN_CODE',
      promotion: null,
      priceCents: 20_000,
    });
    expect((await check(`DRAFT-${RUN}`)).result).toBe('NOT_ACTIVE');
    expect((await check(`OLD-${RUN}`)).result).toBe('EXPIRED');
    expect((await check(`SOON-${RUN}`)).result).toBe('NOT_STARTED');
    expect(await check(`CAT-${RUN}`)).toMatchObject({
      result: 'WRONG_CATEGORY',
      scope: [other.name],
    });
    expect(await check(`PKG-${RUN}`)).toMatchObject({
      result: 'WRONG_PACKAGE',
      discountCents: null,
      scope: [pkg.name],
    });
    expect(await check(`PKG-${RUN}`, 'PACKAGE', pkg.id)).toMatchObject({
      result: 'APPLIES',
      priceCents: 15_000,
      discountCents: 1_500,
    });

    // Nothing is ordered, counted or logged by a check.
    const listed = exact(PromotionList, await call('get', '/promotions', people.staffA)).items;
    expect(listed.find((p) => p.id === ok.id)?.usageCount).toBe(0);
    expect(await auditActions(ok.id)).toEqual(['catalog.promotion.created']);

    // Another firm's service, or none, is not found; the item is required.
    const catB = await mkCategory({}, people.ownerB, ids.firmB);
    const svcB = await mkService(catB.id, {}, ids.firmB);
    for (const itemId of [svcB.id, randomUUID()]) {
      expectError(
        await call('post', '/promotions/check', people.staffA, {
          code: `OK-${RUN}`,
          itemType: 'SERVICE',
          itemId,
        }),
        404,
        'NOT_FOUND',
      );
    }
    expectError(
      await call('post', '/promotions/check', people.staffA, { code: `OK-${RUN}` }),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('reports an exhausted code and serializes concurrent real redemptions', async () => {
    const cat = await mkCategory();
    const svc = await mkService(cat.id, { basePriceCents: 20_000 });
    const code = `LIMIT-${run.toUpperCase()}`;
    const promo = exact(
      Promotion,
      await call('post', '/promotions', people.ownerA, {
        name: name('limited promo'),
        discountType: 'PERCENTAGE',
        value: 1_000,
        appliesTo: 'SERVICES',
        targetIds: [svc.id],
        promoCode: code,
        stackable: true,
        usageLimit: 1,
        activate: true,
      }),
      201,
    );
    const olderClientUpdate = exact(
      Promotion,
      await call('put', `/promotions/${promo.id}`, people.ownerA, {
        name: promo.name,
        discountType: promo.discountType,
        value: promo.value,
        appliesTo: promo.appliesTo,
        targetIds: promo.targetIds,
        promoCode: promo.promoCode,
        stackable: promo.stackable,
      }),
    );
    expect(olderClientUpdate.usageLimit).toBe(1);
    const clearLimit = exact(
      Promotion,
      await call('put', `/promotions/${promo.id}`, people.ownerA, {
        name: promo.name,
        discountType: promo.discountType,
        value: promo.value,
        appliesTo: promo.appliesTo,
        targetIds: promo.targetIds,
        promoCode: promo.promoCode,
        stackable: promo.stackable,
        usageLimit: null,
      }),
    );
    expect(clearLimit.usageLimit).toBeNull();
    const restoreLimit = exact(
      Promotion,
      await call('put', `/promotions/${promo.id}`, people.ownerA, {
        name: promo.name,
        discountType: promo.discountType,
        value: promo.value,
        appliesTo: promo.appliesTo,
        targetIds: promo.targetIds,
        promoCode: promo.promoCode,
        stackable: promo.stackable,
        usageLimit: 1,
      }),
    );
    expect(restoreLimit.usageLimit).toBe(1);
    const clientId = randomUUID();
    const invoiceIds = [randomUUID(), randomUUID()];
    await asOwner(ids.firmA, async (tx) => {
      await tx.client.create({
        data: {
          id: clientId,
          businessId: ids.firmA,
          displayName: name('client'),
          email: `limit-${run}@r55.test`,
        },
      });
      for (const [index, id] of invoiceIds.entries()) {
        await tx.invoice.create({
          data: {
            id,
            businessId: ids.firmA,
            clientId,
            number: `LIMIT-${run}-${index}`,
          },
        });
      }
    });
    const redeem = (invoiceId: string) =>
      asOwner(ids.firmA, (tx) =>
        tx.promotionRedemption.create({
          data: {
            businessId: ids.firmA,
            promotionId: promo.id,
            invoiceId,
            clientId,
            discountCents: 2_000,
          },
        }),
      );
    const attempts = await Promise.allSettled(invoiceIds.map(redeem));
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
    const rejected = attempts.find((attempt) => attempt.status === 'rejected');
    expect(rejected?.status).toBe('rejected');
    if (rejected?.status === 'rejected') {
      expect(String(rejected.reason).toLowerCase()).toContain('usage limit reached');
    }

    const checked = exact(
      PromotionCodeCheck,
      await call('post', '/promotions/check', people.staffA, {
        code,
        itemType: 'SERVICE',
        itemId: svc.id,
      }),
    );
    expect(checked).toMatchObject({
      result: 'USAGE_LIMIT_REACHED',
      promotion: { id: promo.id, usageLimit: 1 },
      priceCents: 20_000,
      discountCents: null,
    });
    const listed = exact(PromotionList, await call('get', '/promotions', people.staffA)).items;
    expect(listed.find((item) => item.id === promo.id)).toMatchObject({
      usageCount: 1,
      usageLimit: 1,
    });
  });
});

describe('firm B against firm A', () => {
  it('never reads, changes or deletes firm A’s catalog, nor uses its ids', async () => {
    const cat = await mkCategory();
    const svc = await mkService(cat.id);
    const pkg = await mkPackage(cat.id, [svc.id]);
    const promo = exact(
      Promotion,
      await call('post', '/promotions', people.ownerA, {
        name: name('promo'),
        discountType: 'FIXED',
        value: 100,
        appliesTo: 'ALL',
      }),
      201,
    );
    const asB = (
      method: 'get' | 'post' | 'patch' | 'put' | 'delete',
      path: string,
      body?: object,
    ) => call(method, path, people.ownerB, body, ids.firmB);

    for (const [method, path, body] of [
      ['get', `/services/${svc.id}`],
      ['get', `/services/${svc.id}/usage`],
      ['patch', `/services/${svc.id}`, { version: svc.version, shortDescription: 'Hijacked' }],
      ['post', `/services/${svc.id}/activate`],
      ['post', `/services/${svc.id}/deactivate`],
      ['post', `/services/${svc.id}/archive`],
      ['post', `/services/${svc.id}/duplicate`],
      ['delete', `/services/${svc.id}`],
      ['put', `/categories/${cat.id}`, { name: 'Hijacked' }],
      ['post', `/categories/${cat.id}/merge`, { intoId: randomUUID() }],
      ['delete', `/categories/${cat.id}`],
      ['get', `/packages/${pkg.id}`],
      ['patch', `/packages/${pkg.id}`, { version: pkg.version, shortDescription: 'Hijacked' }],
      ['post', `/packages/${pkg.id}/activate`],
      ['post', `/packages/${pkg.id}/deactivate`],
      ['post', `/packages/${pkg.id}/duplicate`],
      ['post', `/packages/${pkg.id}/archive`],
      [
        'put',
        `/promotions/${promo.id}`,
        { name: 'Hijacked', discountType: 'FIXED', value: 1, appliesTo: 'ALL' },
      ],
      ['post', `/promotions/${promo.id}/end`],
    ] as const) {
      const res = await asB(method, path, body);
      expect([res.status, codeOf(res), method, path].join(' ')).toBe(
        [404, 'NOT_FOUND', method, path].join(' '),
      );
    }
    // The category merge target must be the firm's own.
    const own = await mkCategory({}, people.ownerB, ids.firmB);
    expectError(
      await asB('post', `/categories/${own.id}/merge`, { intoId: cat.id }),
      400,
      'VALIDATION_FAILED',
    );

    // Firm B's lists show nothing of firm A's.
    const services = exact(
      CatalogServicePage,
      await asB('get', '/services?status=all&pageSize=100'),
    );
    expect(services.items.map((s) => s.id)).not.toContain(svc.id);
    expect(
      exact(ServiceCategoryList, await asB('get', '/categories')).items.map((c) => c.id),
    ).not.toContain(cat.id);
    expect(
      exact(ServicePackageList, await asB('get', '/packages')).items.map((p) => p.id),
    ).not.toContain(pkg.id);
    expect(
      exact(PromotionList, await asB('get', '/promotions')).items.map((p) => p.id),
    ).not.toContain(promo.id);

    // Firm A's ids in firm B's bodies are refused as if they did not exist.
    expectError(
      await asB('post', '/services', {
        name: name('service'),
        categoryId: cat.id,
        shortDescription: 'x',
        pricingType: 'CUSTOM_QUOTE',
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await asB('post', '/packages', {
        name: name('package'),
        categoryId: own.id,
        shortDescription: 'x',
        services: [{ serviceId: svc.id, included: true }],
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await asB('post', '/packages/pricing', {
        services: [{ serviceId: svc.id, included: true }],
        packagePriceCents: null,
        discountType: 'NONE',
        discountValue: null,
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await asB('post', '/promotions', {
        name: name('promo'),
        discountType: 'FIXED',
        value: 100,
        appliesTo: 'SERVICES',
        targetIds: [svc.id],
      }),
      400,
      'VALIDATION_FAILED',
    );
    // Firm B's owner names firm A in the header: not a member there, so 404 and nothing happens.
    expectError(await call('get', `/services/${svc.id}`, people.ownerB), 404, 'NOT_FOUND');

    // Firm A's record remains intact; its derived guard still reflects that the package uses it.
    const still = exact(CatalogService, await call('get', `/services/${svc.id}`, people.ownerA));
    expect(still).toEqual({ ...svc, deletable: false });
  });
});

describe('promotion dates without a time', () => {
  const setZone = (timezone: string) =>
    asOwner(ids.firmB, (tx) =>
      tx.businessSettings.upsert({
        where: { businessId: ids.firmB },
        create: { businessId: ids.firmB, timezone },
        update: { timezone },
      }),
    );

  it.each([
    // A plain winter day (CST).
    ['America/Chicago', '2030-01-24', '2030-01-24T06:00:00.000Z', '2030-01-25T05:59:59.999Z'],
    // The clocks go forward: the day has 23 hours.
    ['America/Chicago', '2030-03-10', '2030-03-10T06:00:00.000Z', '2030-03-11T04:59:59.999Z'],
    // The clocks go back: the day has 25 hours.
    ['America/Chicago', '2030-11-03', '2030-11-03T05:00:00.000Z', '2030-11-04T05:59:59.999Z'],
    // Ahead of UTC.
    ['Pacific/Guam', '2030-01-24', '2030-01-23T14:00:00.000Z', '2030-01-24T13:59:59.999Z'],
  ])('in %s, %s runs from its midnight to its last moment', async (zone, day, start, end) => {
    await setZone(zone);
    const input = {
      name: name('date only'),
      discountType: 'PERCENTAGE',
      value: 1_000,
      appliesTo: 'ALL',
      startsOn: day,
      endsOn: day,
    };
    const whole = { startsAt: start, endsAt: end, startsOn: day, endsOn: day };
    const made = exact(
      Promotion,
      await call('post', '/promotions', people.ownerB, input, ids.firmB),
      201,
    );
    expect(made).toMatchObject(whole);
    const saved = await call('put', `/promotions/${made.id}`, people.ownerB, input, ids.firmB);
    expect(exact(Promotion, saved)).toMatchObject(whole);
    const list = await call('get', '/promotions', people.ownerB, undefined, ids.firmB);
    expect(exact(PromotionList, list).items.find((p) => p.id === made.id)).toMatchObject(whole);
  });

  it('keeps an exact start and end, and names their days in the firm’s zone', async () => {
    await setZone('America/Chicago');
    const made = exact(
      Promotion,
      await call(
        'post',
        '/promotions',
        people.ownerB,
        {
          name: name('exact'),
          discountType: 'PERCENTAGE',
          value: 1_000,
          appliesTo: 'ALL',
          startsAt: '2030-01-24T16:30:00.000Z',
          endsAt: '2030-02-01T03:00:00.000Z',
        },
        ids.firmB,
      ),
      201,
    );
    expect(made).toMatchObject({
      startsAt: '2030-01-24T16:30:00.000Z',
      endsAt: '2030-02-01T03:00:00.000Z',
      startsOn: '2030-01-24',
      endsOn: '2030-01-31',
    });
  });
});

describe('business legal entities (T67)', () => {
  it('keeps separate legal invoice identities, defaults, lifecycle, and tenant boundaries', async () => {
    const first = exact(
      BusinessEntity,
      await entityCall('post', '', people.ownerA, {
        legalName: name('Legal entity'),
        addressLine1: '12 Entity Way',
        city: 'Springfield',
        state: 'GA',
        postalCode: '30000',
        country: 'US',
        isDefault: true,
      }),
      201,
    );
    expect(first.isDefault).toBe(true);
    expect(first.addressLine1).toBe('12 Entity Way');
    expect(first.hasLogo).toBe(false);

    expectError(
      await entityCall('post', '', people.ownerA, {
        legalName: first.legalName.toLowerCase(),
        country: 'US',
      }),
      409,
      'DUPLICATE_ENTITY_NAME',
    );

    const second = exact(
      BusinessEntity,
      await entityCall('post', '', people.ownerA, {
        legalName: name('Second legal entity'),
        country: 'US',
        isDefault: true,
      }),
      201,
    );
    expect(second.isDefault).toBe(true);
    expect(
      exact(BusinessEntity, await entityCall('get', `/${first.id}`, people.ownerA)).isDefault,
    ).toBe(false);

    const category = await mkCategory();
    const service = await mkService(category.id, { entityId: second.id });
    expect(service.entityId).toBe(second.id);

    expect((await entityCall('post', `/${second.id}/archive`, people.ownerA)).status).toBe(200);
    const serviceAfterEntityArchive = exact(
      CatalogService,
      await call('patch', `/services/${service.id}`, people.ownerA, {
        version: service.version,
        entityId: second.id,
        shortDescription: 'Existing invoice identity retained',
      }),
    );
    expect(serviceAfterEntityArchive.entityId).toBe(second.id);

    const current = exact(BusinessEntity, await entityCall('get', `/${first.id}`, people.ownerA));
    const updated = exact(
      BusinessEntity,
      await entityCall('patch', `/${first.id}`, people.ownerA, {
        version: current.version,
        legalName: `${current.legalName} Updated`,
      }),
    );
    expect(updated.legalName).toBe(`${current.legalName} Updated`);
    expectError(
      await entityCall('patch', `/${first.id}`, people.ownerA, {
        version: '2000-01-01T00:00:00.000Z',
        city: 'Stale city',
      }),
      409,
      'ENTITY_CHANGED',
    );

    expect((await entityCall('post', `/${first.id}/archive`, people.ownerA)).status).toBe(200);
    expect(
      exact(BusinessEntityList, await entityCall('get', '', people.ownerA)).items.map(
        (item) => item.id,
      ),
    ).not.toContain(first.id);
    expect(
      exact(
        BusinessEntityList,
        await entityCall('get', '?includeArchived=true', people.ownerA),
      ).items.map((item) => item.id),
    ).toContain(first.id);
    expect((await entityCall('post', `/${first.id}/restore`, people.ownerA)).status).toBe(200);
    expect(
      (await auditActions(first.id)).filter((action) => action.startsWith('business_entity.')),
    ).toEqual([
      'business_entity.created',
      'business_entity.updated',
      'business_entity.archived',
      'business_entity.restored',
    ]);

    expectError(
      await entityCall('get', `/${second.id}`, people.ownerB, undefined, ids.firmB),
      404,
      'NOT_FOUND',
    );
    expectError(
      await entityCall(
        'patch',
        `/${second.id}`,
        people.ownerB,
        { version: second.version, legalName: 'Foreign change' },
        ids.firmB,
      ),
      404,
      'NOT_FOUND',
    );
    const categoryB = await mkCategory({}, people.ownerB, ids.firmB);
    expectError(
      await call(
        'post',
        '/services',
        people.ownerB,
        {
          name: name('foreign entity service'),
          categoryId: categoryB.id,
          pricingType: 'CUSTOM_QUOTE',
          entityId: second.id,
        },
        ids.firmB,
      ),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('allows staff to read entities but forbids every entity write', async () => {
    const entity = exact(
      BusinessEntity,
      await entityCall('post', '', people.ownerA, {
        legalName: name('staff write guard'),
        country: 'US',
      }),
      201,
    );
    exact(BusinessEntity, await entityCall('get', `/${entity.id}`, people.staffA));
    const writes = [
      await entityCall('post', '', people.staffA, {
        legalName: name('staff create denied'),
        country: 'US',
      }),
      await entityCall('patch', `/${entity.id}`, people.staffA, {
        version: entity.version,
        legalName: name('staff update denied'),
      }),
      await entityCall('post', `/${entity.id}/archive`, people.staffA),
      await entityCall('post', `/${entity.id}/restore`, people.staffA),
      await entityCall('post', `/${entity.id}/logo/uploads`, people.staffA, {
        variant: 'dark',
        contentType: 'image/png',
        sizeBytes: 1,
        sha256: '0'.repeat(64),
      }),
      await entityCall('post', `/${entity.id}/logo/uploads/confirm`, people.staffA, {
        uploadToken: 'not-a-ticket',
      }),
      await entityCall('delete', `/${entity.id}/logo`, people.staffA),
    ];
    for (const response of writes) expectError(response, 403, 'FORBIDDEN');
  });

  it('serves an entity logo only through its owning firm slug', async () => {
    const entity = exact(
      BusinessEntity,
      await entityCall('post', '', people.ownerA, {
        legalName: name('public logo'),
        country: 'US',
      }),
      201,
    );
    const key = `tenant/${ids.firmA}/entity/${entity.id}/${randomUUID()}.png`;
    await asOwner(ids.firmA, (tx) =>
      tx.businessEntity.update({
        where: { businessId_id: { businessId: ids.firmA, id: entity.id } },
        data: { logoKey: key },
      }),
    );
    logoObjects.set(key, new Uint8Array([1, 2, 3]));
    const own = await request(app.getHttpServer())
      .get(`/api/v1/portal/${ids.slugA}/entities/${entity.id}/logo`)
      .set('x-forwarded-for', viewer());
    expect(own.status).toBe(200);
    expect(own.headers['content-type']).toContain('image/png');

    const foreign = await request(app.getHttpServer())
      .get(`/api/v1/portal/${ids.slugB}/entities/${entity.id}/logo`)
      .set('x-forwarded-for', viewer());
    expectError(foreign, 404, 'NOT_FOUND');
  });
});

describe('package order database contract', () => {
  it('keeps test orders isolated and enforces tenant, totals, idempotency and invoice invariants', async () => {
    const category = await mkCategory();
    const service = await mkService(category.id);
    const pkg = await mkPackage(category.id, [service.id]);
    const clientA = await asOwner(ids.firmA, (tx) =>
      tx.client.create({
        data: { businessId: ids.firmA, displayName: name('checkout client A') },
        select: { id: true },
      }),
    );
    const clientB = await asOwner(ids.firmB, (tx) =>
      tx.client.create({
        data: { businessId: ids.firmB, displayName: name('checkout client B') },
        select: { id: true },
      }),
    );
    const paidAt = new Date();
    const testOrderData = {
      businessId: ids.firmA,
      clientId: clientA.id,
      packageId: pkg.id,
      addOns: [{ name: 'Extra review', priceCents: 2500 }],
      subtotalCents: 15_000,
      discountCents: 15_000,
      discountReason: 'R9 test 100% discount',
      taxCents: 0,
      totalCents: 0,
      status: 'PAID' as const,
      isTest: true,
      idempotencyKey: randomUUID(),
      paidAt,
    };
    const testOrder = await asOwner(ids.firmA, (tx) =>
      tx.packageOrder.create({ data: testOrderData }),
    );

    expect(testOrder).toMatchObject({
      businessId: ids.firmA,
      clientId: clientA.id,
      packageId: pkg.id,
      isTest: true,
      invoiceId: null,
      status: 'PAID',
      totalCents: 0,
      addOns: [{ name: 'Extra review', priceCents: 2500 }],
    });
    expect(
      await asApp(ids.firmA, (tx) =>
        tx.packageOrder.findUnique({
          where: { businessId_id: { businessId: ids.firmA, id: testOrder.id } },
        }),
      ),
    ).toMatchObject({ id: testOrder.id, isTest: true });
    expect(
      await asApp(ids.firmB, (tx) => tx.packageOrder.findFirst({ where: { id: testOrder.id } })),
    ).toBeNull();

    await expect(
      asOwner(ids.firmA, (tx) =>
        tx.packageOrder.create({
          data: { ...testOrderData, totalCents: 1, idempotencyKey: randomUUID() },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      asOwner(ids.firmA, (tx) =>
        tx.packageOrder.create({
          data: {
            ...testOrderData,
            status: 'AWAITING_PAYMENT',
            paidAt: null,
            idempotencyKey: randomUUID(),
          },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      asOwner(ids.firmA, (tx) =>
        tx.packageOrder.create({
          data: {
            ...testOrderData,
            isTest: false,
            status: 'AWAITING_PAYMENT',
            paidAt: null,
            subtotalCents: 15_000,
            discountCents: 0,
            totalCents: 15_000,
            idempotencyKey: randomUUID(),
          },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      asOwner(ids.firmA, (tx) =>
        tx.packageOrder.create({
          data: { ...testOrderData, paidAt: null, idempotencyKey: randomUUID() },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      asOwner(ids.firmA, (tx) =>
        tx.packageOrder.create({
          data: { ...testOrderData, idempotencyKey: testOrderData.idempotencyKey },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      asOwner(ids.firmA, (tx) =>
        tx.packageOrder.create({
          data: {
            ...testOrderData,
            clientId: clientB.id,
            idempotencyKey: randomUUID(),
          },
        }),
      ),
    ).rejects.toThrow();

    const invoice = await asOwner(ids.firmA, (tx) =>
      tx.invoice.create({
        data: {
          businessId: ids.firmA,
          clientId: clientA.id,
          number: `R9-${run}-${randomUUID()}`,
        },
        select: { id: true },
      }),
    );
    const realOrderData = {
      businessId: ids.firmA,
      clientId: clientA.id,
      packageId: pkg.id,
      invoiceId: invoice.id,
      subtotalCents: 15_000,
      discountCents: 0,
      taxCents: 0,
      totalCents: 15_000,
      status: 'AWAITING_PAYMENT' as const,
      isTest: false,
      idempotencyKey: randomUUID(),
    };
    await asOwner(ids.firmA, (tx) => tx.packageOrder.create({ data: realOrderData }));
    const zeroInvoice = await asOwner(ids.firmA, (tx) =>
      tx.invoice.create({
        data: {
          businessId: ids.firmA,
          clientId: clientA.id,
          number: `R9-zero-${run}-${randomUUID()}`,
        },
        select: { id: true },
      }),
    );
    await expect(
      asOwner(ids.firmA, (tx) =>
        tx.packageOrder.create({
          data: {
            ...realOrderData,
            invoiceId: zeroInvoice.id,
            subtotalCents: 0,
            totalCents: 0,
            idempotencyKey: randomUUID(),
          },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      asOwner(ids.firmA, (tx) =>
        tx.packageOrder.create({ data: { ...realOrderData, idempotencyKey: randomUUID() } }),
      ),
    ).rejects.toThrow();
  });
});
