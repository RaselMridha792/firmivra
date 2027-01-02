// R8 step 2, the tenant isolation suite. Table-driven over every route the API serves, read
// from the Nest router at test time (routes.ts), so a new route without a case fails here:
// - a member of firm Q gets 404 naming firm P (x-business-id), on every firm route;
// - a member of firm Q gets 404 on firm P's records by id, on every route that takes one;
// - a client of firm P gets 404 at firm Q's portal, on every client route;
// - client Y gets 404 on client X's records in the same firm;
// - a record id in a body (cases' `bodyIds`) is refused (4xx) when it is firm P's in firm Q, or
//   client X's for client Y, with the rest of the request their own (a nested one too: set in
//   each object of the case's body that has its key);
// - none of those refusals changed a row of firm P;
// - firm Q's lists and client Y's portal lists show none of firm P's or client X's records;
// - the Super Admin routes refuse firm and client sessions, and the firm and portal routes
//   refuse a Super Admin;
// - and the positive control: firm P's own Owner and client X reach every case (2xx, or the
//   case's `expect`), so a 404 above is the wall and not a broken case.
//
// Adding a route: put its case in test/isolation/cases/<module>.ts (one file per module; see
// world.ts for the shapes). A route with a record param or a record id in its body schema needs
// `cases`; a record it names that no
// file creates yet needs `records`; a route that is neither a firm nor a portal route goes in
// `excluded` with the reason.
import { readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { AppModule } from '../../src/app.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { ESIGN_STORE } from '../../src/esign/engine/engine.types.js';
import { esignStore } from './cases/esign.js';
import { type ApiRoute, apiRoutes, fillPath, paramsOf } from './routes.js';
import {
  type CaseModule,
  type NewUser,
  type OwnIds,
  type Person,
  type RecordCase,
  World,
} from './world.js';

/** Every cases/<module>.ts, merged; the same key in two files is an error. */
async function loadCases() {
  const dir = new URL('./cases/', import.meta.url);
  const merged = {
    records: {} as NonNullable<CaseModule['records']>,
    cases: {} as Record<string, RecordCase & { file: string }>,
    excluded: {} as Record<string, string>,
    moduleOff: {} as Record<string, string>,
    duplicates: [] as string[],
  };
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.ts'))
    .sort()) {
    const mod = (await import(new URL(file, dir).href)) as CaseModule;
    for (const [key, def] of Object.entries(mod.records ?? {})) {
      if (key in merged.records) merged.duplicates.push(`record ${key} (${file})`);
      merged.records[key] = def;
    }
    for (const [key, c] of Object.entries(mod.cases ?? {})) {
      if (key in merged.cases) merged.duplicates.push(`case ${key} (${file})`);
      merged.cases[key] = { ...c, file };
    }
    for (const [key, why] of Object.entries(mod.excluded ?? {})) {
      if (key in merged.excluded) merged.duplicates.push(`excluded ${key} (${file})`);
      merged.excluded[key] = why;
    }
    for (const [key, why] of Object.entries(mod.moduleOff ?? {})) {
      if (key in merged.moduleOff) merged.duplicates.push(`moduleOff ${key} (${file})`);
      merged.moduleOff[key] = why;
    }
  }
  return merged;
}
const {
  records: RECORDS,
  cases: CASES,
  excluded: EXCLUDED,
  moduleOff: MODULE_OFF,
  duplicates,
} = await loadCases();

/**
 * The sweeps over every body case (one request per body id, more with each module) get the
 * positive control's time; the 30 s default is for single checks.
 */
const SWEEP_MS = 180_000;

/**
 * Path params that are not records, each tied to the routes that use it, with a value valid for
 * any firm. The same name on any other route is a record param and needs a case.
 */
const FIXED_PARAMS: { param: string; value: string; routes: RegExp }[] = [
  { param: 'year', value: '2025', routes: /\/tax-years\/:year(\/history)?$/ },
  // A tax year of a payroll client's year-end checklist, not a record.
  { param: 'taxYear', value: '2030', routes: /\/payroll\/clients\/:id\/year-end\/:taxYear$/ },
  { param: 'kind', value: 'terms', routes: /\/legal\/:kind(\/versions(\/:version)?)?$/ },
  { param: 'version', value: '1', routes: /\/legal\/:kind\/versions\/:version$/ },
  // Each agreement record has version 1.
  { param: 'version', value: '1', routes: /\/agreements\/:agreementId\/versions\/:version$/ },
  { param: 'key', value: 'tax-bracket', routes: /\/calculators\/:key$/ },
  // A brand image kind (code), not a record: the firm's own branding (branding.e2e).
  { param: 'kind', value: 'FAVICON', routes: /\/business\/branding\/assets\/:kind$/ },
  { param: 'step', value: 'branding', routes: /\/setup\/steps\/:step$/ },
  // A step of the form (cases/intake-forms.ts's Annual Tax form), not a record.
  { param: 'stepKey', value: 'personal', routes: /\/intakes\/:id\/steps\/:stepKey$/ },
  // A share link's token (ACCESS-02), not a record: a made-up one is 410 at any firm.
  { param: 'token', value: 'T'.repeat(43), routes: /\/me\/intake-forms\/shared\/:token\/start$/ },
  // Each Firm Sign template record has version 1 (cases/esign.ts).
  {
    param: 'version',
    value: '1',
    routes: /\/esign\/templates\/:templateId\/versions\/:version\/restore$/,
  },
  // BK-RPT: a report version number, not a record (the case's report has none yet: 404).
  {
    param: 'version',
    value: '1',
    routes: /\/bookkeeping\/reports\/:id\/versions\/:version\/(csv|xlsx|pdf)$/,
  },
  // Each automation rule record has a version 1 (cases/automations.ts).
  { param: 'version', value: '1', routes: /\/automations\/rules\/:id\/versions\/:version$/ },
  // Each message template record has version 1 (cases/templates.ts).
  {
    param: 'version',
    value: '1',
    routes: /\/business\/templates\/:id\/versions\/:version(\/restore)?$/,
  },
  // A provider code of the Integrations catalog (cases/integrations.ts), not a record.
  {
    param: 'provider',
    value: 'quickbooks',
    routes: /\/business\/integrations\/providers\/:provider(\/connect|\/companies)?$/,
  },
  // Each saved report record has version 1 (cases/report-builder.ts).
  {
    param: 'version',
    value: '1',
    routes: /\/business\/reports\/saved\/:id\/versions\/:version(\/restore)?$/,
  },
  // Each tax plan record has a version 1 (cases/tax-planning.ts).
  {
    param: 'version',
    value: '1',
    routes: /\/tax-planning\/plans\/:id\/versions\/:version(\/(pdf|document|docx|layout))?$/,
  },
  // A resource of the approved catalog (kept in code), not a record.
  {
    param: 'key',
    value: 'year-end-planning-checklist',
    // C17 (Review 2): editing it too (the firm's own copy).
    routes: /\/tax-planning\/resources\/:key(\/send)?$/,
  },
  // Each advisory plan record has a version 1 (cases/advisory.ts).
  { param: 'version', value: '1', routes: /\/advisory\/plans\/:id\/versions\/:version(\/pdf)?$/ },
  // A picture of the plan's document names a file in the plan's own folder in storage, no record;
  // another plan's or firm's is 404 (advisory-plan-document.e2e.test.ts).
  {
    param: 'pictureId',
    value: '0199d000-0000-7000-8000-000000000001',
    routes: /\/advisory\/plans\/:id\/document\/pictures\/:pictureId$/,
  },
  // A role of the firm (code), not a record: its grid is the firm's own (cases in roles e2e).
  { param: 'role', value: 'MANAGER', routes: /\/business\/roles\/:role\/permissions$/ },
  // A resource of the approved library (kept in code), not a record.
  {
    param: 'key',
    value: 'funding-readiness-checklist',
    // B28: its preview too.
    routes: /\/business\/advisory\/resources\/:key\/(send|preview)$/,
  },
  // A-X10 (Q28): a library resource's edit, archive and file (another one than Send's, so the
  // edit's file, still being checked, never holds Send back). A firm's own resource's key is "r-"
  // and its id: firm Q's is not found at firm P either way.
  {
    param: 'key',
    value: 'brand-basics-guide',
    routes: /\/business\/advisory\/resources\/:key(\/(archive|file))?$/,
  },
  // B28: the PDF of a library resource the firm sent a client (kept in code), not a record;
  // A-X10: its file (a firm's own resource's key names its id: firm Q's is not found at firm P).
  {
    param: 'key',
    value: 'cash-flow-basics',
    routes: /\/me\/advisory\/resources\/:key\/(pdf|file)$/,
  },
];
const fixedOf = (path: string): Record<string, string> =>
  Object.fromEntries(
    FIXED_PARAMS.filter((f) => f.routes.test(path)).map((f) => [f.param, f.value]),
  );

const isFirmRoute = (r: ApiRoute) =>
  !r.isPublic &&
  r.roles.some((role) => ['OWNER', 'ADMIN', 'STAFF'].includes(role)) &&
  !r.path.startsWith('/api/v1/portal/');
const isPortalRoute = (r: ApiRoute) =>
  !r.isPublic && r.path.startsWith('/api/v1/portal/:firmSlug/') && r.roles.includes('CLIENT');
const isAdminRoute = (r: ApiRoute) => !r.isPublic && r.roles.includes('SUPER_ADMIN');
/** Every param but the firm's slug and the fixed ones names a record. */
const recordParams = (r: ApiRoute) =>
  paramsOf(r.path).filter((p) => p !== 'firmSlug' && !(p in fixedOf(r.path)));
const keyOf = (r: ApiRoute) => `${r.method} ${r.path}`;
const is2xx = (status: number) => status >= 200 && status < 300;

const fx = inject('fixtures');
const tag = randomUUID().slice(0, 8);
let app: INestApplication;
let routes: ApiRoute[];
const db = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
const own = {} as Record<'p' | 'q', OwnIds>;
const firms = {} as Record<'p' | 'q', { id: string; slug: string }>;
const person = (key: string): Person => ({ id: randomUUID(), email: `iso-${key}-${tag}@iso.test` });
const people = {
  ownerP: person('owner-p'),
  clientY: person('client-y'),
  ownerQ: person('owner-q'),
  clientQ: person('client-q'),
};
const admin: Person = fx.users.admin;
/** The world the refusal tests share: one of each record. */
let base: World;
/** One of each record in firm Q, and a second set in firm P (client Y's), for the body swaps. */
let q: World;
let peer: World;
const tokens = new Map<string, string>();

async function tokenFor(who: Person, pool: 'STAFF' | 'CLIENT' | 'ADMIN'): Promise<string> {
  const cached = tokens.get(who.id);
  if (cached) return cached;
  const { token } = await app.get(TokenService).signLocal(who.id, pool);
  tokens.set(who.id, token);
  return token;
}

const as = {
  firm: (who: Person, firmId: string) => ({ who, pool: 'STAFF' as const, firmId }),
  client: (who: Person) => ({ who, pool: 'CLIENT' as const }),
  admin: () => ({ who: admin, pool: 'ADMIN' as const }),
};
type Actor = { who: Person; pool: 'STAFF' | 'CLIENT' | 'ADMIN'; firmId?: string };

async function call(route: ApiRoute, path: string, actor: Actor, body?: object): Promise<Response> {
  const method = route.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
  let req = request(app.getHttpServer())
    [method](path)
    .query(CASES[keyOf(route)]?.query ?? {})
    .set('authorization', `Bearer ${await tokenFor(actor.who, actor.pool)}`);
  if (actor.firmId) req = req.set('x-business-id', actor.firmId);
  return route.method === 'GET' || route.method === 'DELETE' ? req : req.send(body ?? {});
}

const show = (res: Response) => `${res.status} ${JSON.stringify(res.body).slice(0, 300)}`;

/** One login, committed in its own transaction (see NewUser in world.ts for why). */
const newUser: NewUser = async ({ id, email, pool, name }) => {
  await runInScope(db, { kind: 'platform' }, (tx) =>
    tx.user.create({ data: { id, cognitoSub: id, pool, email, name } }),
  );
};

/** A world of firm P's (or Q's) records with at least `keys` in it. */
function buildWorld(keys: string[], k: 'p' | 'q' = 'p'): Promise<World> {
  return runInScope(db, { kind: 'business', businessId: firms[k].id }, async (tx) => {
    const world = new World(
      RECORDS,
      {
        tx,
        businessId: firms[k].id,
        owner: k === 'p' ? people.ownerP : people.ownerQ,
        own: own[k],
      },
      newUser,
    );
    await world.getAll(keys);
    return world;
  });
}

/** Every table with a business_id, except the audit log (reads write to it). */
async function businessTables(): Promise<string[]> {
  const tables = await db.$queryRaw<{ name: string }[]>`
    SELECT c.table_name AS name FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public' AND c.column_name = 'business_id'
      AND t.table_type = 'BASE TABLE' AND c.table_name <> 'audit_logs'
    ORDER BY 1`;
  return tables.map((t) => t.name.replace(/"/g, ''));
}

/** A hash of every row of firm P, table by table. */
async function fingerprint(): Promise<Record<string, string>> {
  const tables = await businessTables();
  return runInScope(db, { kind: 'business', businessId: firms.p.id }, async (tx) => {
    const out: Record<string, string> = {};
    for (const name of tables) {
      const [row] = await tx.$queryRawUnsafe<{ n: number; h: string }[]>(
        `SELECT count(*)::int AS n, md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), ''))
           AS h FROM "${name}" t WHERE business_id = $1::uuid`,
        firms.p.id,
      );
      out[name] = `${row?.n ?? 0}:${row?.h ?? ''}`;
    }
    return out;
  });
}

beforeAll(async () => {
  for (const [key, p] of Object.entries(people)) {
    const pool = key.startsWith('client') ? 'CLIENT' : 'STAFF';
    await newUser({ ...p, pool, name: `Fake ${key}` });
  }
  await runInScope(db, { kind: 'platform' }, async (tx) => {
    for (const k of ['p', 'q'] as const) {
      firms[k] = await tx.business.create({
        data: { slug: `iso-${k}-${tag}`, name: `Fake Firm ${k} ${tag}`, status: 'ACTIVE' },
        select: { id: true, slug: true },
      });
    }
  });
  for (const k of ['p', 'q'] as const) {
    const [ownerKey, clientKey] =
      k === 'p' ? (['ownerP', 'clientY'] as const) : (['ownerQ', 'clientQ'] as const);
    await runInScope(db, { kind: 'business', businessId: firms[k].id }, async (tx) => {
      const businessId = firms[k].id;
      // Firm Sign on (cases/esign.ts): its routes are swept like any other.
      await tx.$queryRaw`SELECT app_set_business_module(${businessId}::uuid, 'esign', true, 'isolation suite')`;
      await tx.membership.create({
        data: { businessId, userId: people[ownerKey].id, role: 'OWNER', status: 'ACTIVE' },
      });
      const login = people[clientKey];
      const client = await tx.client.create({
        data: { businessId, displayName: `Fake ${clientKey}`, email: login.email },
      });
      await tx.clientAccount.create({
        data: {
          businessId,
          userId: login.id,
          clientId: client.id,
          email: login.email,
          status: 'ACTIVE',
        },
      });
      const service = (kind: 'ANNUAL_TAX' | 'BOOKKEEPING', name: string) =>
        tx.service.create({ data: { businessId, kind, name } }).then((s) => s.id);
      own[k] = {
        service: await service('ANNUAL_TAX', 'Fake annual tax'),
        bookkeeping: await service('BOOKKEEPING', 'Fake bookkeeping'),
      };
    });
  }
  base = await buildWorld(Object.keys(RECORDS));
  q = await buildWorld(Object.keys(RECORDS), 'q');
  peer = await buildWorld(Object.keys(RECORDS));

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  // Firm Sign's files in memory (cases/esign.ts puts each record's PDF there).
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(env)],
  })
    .overrideProvider(ESIGN_STORE)
    .useValue(esignStore)
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
  routes = apiRoutes(app);
});

afterAll(async () => {
  await app?.close();
  await db.$disconnect();
});

const fill = (route: ApiRoute, firmSlug: string, records: Record<string, string> = {}) =>
  fillPath(route.path, { firmSlug, ...fixedOf(route.path), ...records });

/**
 * Routes whose record params all have a case. The sweeps run over these; a route without its
 * case fails the coverage test instead.
 */
const ready = (r: ApiRoute) => {
  const c = CASES[keyOf(r)];
  return recordParams(r).every((p) => c?.params[p] !== undefined);
};

const recordsOf = (c: RecordCase, world: World) =>
  Object.fromEntries(Object.entries(c.params).map(([param, key]) => [param, world.rec[key]!]));

/**
 * The case's body, its `bodyIds` from `world`, except `swap.field`, which gets `swap.id`; with
 * `swap.alone`, the other `bodyIds` are left out. A list field gets a list of one.
 */
function bodyOf(
  route: ApiRoute,
  ids: OwnIds,
  world: World,
  swap?: { field: string; id: string; alone?: boolean },
): object | undefined {
  const c = CASES[keyOf(route)];
  const body = typeof c?.body === 'function' ? c.body({ own: ids }) : c?.body;
  if (!c?.bodyIds) return body;
  const out = structuredClone({ ...body }) as Record<string, unknown>;
  for (const [field, key] of Object.entries(c.bodyIds)) {
    if (swap?.alone && field !== swap.field) continue;
    const id = field === swap?.field ? swap.id : world.rec[key]!;
    const value = route.bodyIdFields.find((f) => f.path === field)?.list ? [id] : id;
    if (field.includes('.')) setPath(out, field.split('.'), value);
    else out[field] = value;
  }
  return out;
}

/**
 * A nested body id (`recipients.who.userId`): set in every item of each list on the way, where
 * the case's body already has the key (its placeholder), so a list of one object (or one object
 * per kind) carries it. A placeholder left unset (a swap `alone`) fails validation, so that
 * variant is skipped.
 */
function setPath(node: unknown, [key, ...rest]: string[], value: unknown): void {
  if (Array.isArray(node)) {
    for (const item of node) setPath(item, [key!, ...rest], value);
    return;
  }
  if (!node || typeof node !== 'object' || !(key! in node)) return;
  const obj = node as Record<string, unknown>;
  if (rest.length === 0) obj[key!] = value;
  else setPath(obj[key!], rest, value);
}

const codeOf = (res: Response) => (res.body as { error?: { code?: string } }).error?.code;
const leaked = (res: Response, ids: string[]) => {
  const text = JSON.stringify(res.body);
  return ids.filter((id) => text.includes(id));
};
const firmPIds = () => [
  firms.p.id,
  ...Object.values(base.rec),
  ...Object.values(peer.rec),
  ...Object.values(own.p),
];
/** How many body ids the cases of these routes name (that `only` keeps). */
const bodyIdCount = (pred: (r: ApiRoute) => boolean, only = (_: string) => true) =>
  routes
    .filter(pred)
    .flatMap((r) => Object.values(CASES[keyOf(r)]?.bodyIds ?? {}))
    .filter(only).length;

/**
 * Sends each record the cases' bodies name, one at a time, from firm P's base world, in a
 * request otherwise all `other`'s (its path records and its other body records), and again
 * without the other body records where they are optional (one check can't hide behind another).
 * Expects a refusal: a 4xx, not the case's `expect` (what P's people get for their own), the
 * same status and code as a random id gets (so it says nothing of P's record), naming none of
 * firm P's other records.
 */
async function bodySwaps(
  list: ApiRoute[],
  other: World,
  actor: Actor,
  slug: string,
  ids: OwnIds,
  only: (record: string) => boolean = () => true,
) {
  const failures: string[] = [];
  let sent = 0;
  for (const route of list.filter(ready)) {
    const c = CASES[keyOf(route)];
    const entries = Object.entries(c?.bodyIds ?? {});
    for (const [field, record] of entries) {
      if (!c || !only(record)) continue;
      for (const alone of entries.length > 1 ? [false, true] : [false]) {
        const path = fill(route, slug, recordsOf(c, other));
        const send = (id: string) =>
          call(route, path, actor, bodyOf(route, ids, other, { field, id, alone }));
        const theirs = base.rec[record]!;
        const res = await send(theirs);
        if (alone && codeOf(res) === 'VALIDATION_FAILED') continue; // another body id is required
        sent++;
        const label = `${keyOf(route)} ${field}${alone ? ' alone' : ''}`;
        if (res.status < 400 || res.status >= 500 || res.status === c.expect)
          failures.push(`${label}: ${show(res)}`);
        const unknown = await send(randomUUID());
        if (unknown.status !== res.status || codeOf(unknown) !== codeOf(res))
          failures.push(`${label}: ${show(res)}, but a random id gets ${show(unknown)}`);
        const named = leaked(
          res,
          firmPIds().filter((id) => id !== theirs),
        );
        if (named.length) failures.push(`${label}: the refusal names ${named.join(', ')}`);
      }
    }
  }
  return { failures, sent };
}

const HOW_TO_ADD =
  'Add it in test/isolation/cases/<module>.ts: `cases` maps "METHOD /api/v1/path" to ' +
  '{ params: { <param>: "<record>" }, bodyIds?: { <field>: "<record>" }, body?, expect? }; a ' +
  'record no file creates yet goes in ' +
  '`records` as { create(ctx) { ...return id } } (see world.ts); a route that is neither a firm ' +
  'nor a portal route goes in `excluded` with the reason; a firm or portal route behind a module ' +
  'that is off in every firm goes in `moduleOff` with the reason until the module is on; a body ' +
  'uuid or `...Id` field that names no record goes in NOT_RECORDS (body-ids.ts) with the reason; ' +
  'a nested body id (`items.clientId`) is a dotted `bodyIds` key, its body holding the key in ' +
  'each object that carries it. "No zod schema the suite can read" and "body ids under a ' +
  "record's keys aren't swept yet\" need the reader in body-ids.ts or the sweep extended, not a " +
  'case.';

describe('tenant isolation (R8 step 2)', () => {
  it('every route is covered: a case per record route, an excluded reason for the rest', () => {
    expect(duplicates, 'the same key in two case files').toEqual([]);
    const problems: string[] = [];
    const keys = new Set(routes.map(keyOf));
    for (const route of routes) {
      const key = keyOf(route);
      if (isAdminRoute(route)) {
        if (key in EXCLUDED) problems.push(`${key}: a Super Admin route is swept, not excluded`);
        continue;
      }
      const checked = isFirmRoute(route) || isPortalRoute(route);
      if (!checked) {
        if (!(key in EXCLUDED))
          problems.push(`${key}: not a firm, portal or Super Admin route, and not excluded`);
        continue;
      }
      if (key in EXCLUDED) problems.push(`${key}: a firm or portal route can't be excluded`);
      const params = recordParams(route);
      const fields = route.bodyIdFields.map((f) => f.path);
      const c = CASES[key];
      if (key in MODULE_OFF) {
        if (c) problems.push(`${key} (${c.file}): has a case, so it can't be in moduleOff too`);
        continue;
      }
      if (route.bodyUnreadable) problems.push(`${key}: ${route.bodyUnreadable}`);
      for (const f of fields.filter((f) => f.includes('*')))
        problems.push(`${key}: ${f}: body ids under a record's keys aren't swept yet`);
      if (params.length === 0 && fields.length === 0) {
        // A case can still exercise a tenant-context-only read route's positive control. There
        // are no record identifiers to attack, so the general firm-list sweep checks its boundary.
        continue;
      }
      if (!c) {
        problems.push(
          `${key}: no case for ${[...params.map((p) => `:${p}`), ...fields].join(', ')}`,
        );
        continue;
      }
      const named = Object.keys(c.bodyIds ?? {});
      if (named.sort().join(',') !== [...fields].sort().join(','))
        problems.push(
          `${key} (${c.file}): bodyIds map ${named.join(',') || 'nothing'}, the body has ${fields.join(',') || 'none'}`,
        );
      const mapped = Object.keys(c.params).sort().join(',');
      if (mapped !== [...params].sort().join(','))
        problems.push(
          `${key} (${c.file}): params map ${mapped || 'nothing'}, the path has ${params.join(',')}`,
        );
      for (const rec of [...Object.values(c.params), ...Object.values(c.bodyIds ?? {})])
        if (!(rec in base.rec))
          problems.push(`${key} (${c.file}): no record "${rec}" in any records export`);
    }
    for (const [key, c] of Object.entries(CASES))
      if (!keys.has(key)) problems.push(`${key} (${c.file}): no such route`);
    for (const [key, why] of Object.entries(EXCLUDED)) {
      if (!keys.has(key)) problems.push(`${key}: excluded, but no such route`);
      if (why.trim().length < 10) problems.push(`${key}: excluded without a reason`);
    }
    for (const [key, why] of Object.entries(MODULE_OFF)) {
      const route = routes.find((r) => keyOf(r) === key);
      if (!route) problems.push(`${key}: in moduleOff, but no such route`);
      else if (!isFirmRoute(route) && !isPortalRoute(route))
        problems.push(`${key}: in moduleOff, but not a firm or portal route`);
      if (why.trim().length < 10) problems.push(`${key}: in moduleOff without a reason`);
    }
    expect(problems, HOW_TO_ADD).toEqual([]);
  });

  describe('refusals', () => {
    let before: Record<string, string>;
    beforeAll(async () => {
      before = await fingerprint();
    });

    // One request per firm route, one after another: as many as the sweeps, so their time.
    it(
      'a member of firm Q gets 404 naming firm P, on every firm route',
      async () => {
        const failures: string[] = [];
        for (const route of routes.filter(isFirmRoute).filter(ready)) {
          const c = CASES[keyOf(route)];
          const path = fill(route, firms.p.slug, c ? recordsOf(c, base) : {});
          const res = await call(
            route,
            path,
            as.firm(people.ownerQ, firms.p.id),
            bodyOf(route, own.p, base),
          );
          if (res.status !== 404) failures.push(`${keyOf(route)}: ${show(res)}`);
        }
        expect(failures).toEqual([]);
      },
      SWEEP_MS,
    );

    it(
      "a member of firm Q gets 404 on firm P's records by id, in firm Q",
      async () => {
        const failures: string[] = [];
        for (const route of routes.filter(isFirmRoute).filter(ready)) {
          const c = CASES[keyOf(route)];
          if (!c || recordParams(route).length === 0) continue;
          const res = await call(
            route,
            fill(route, firms.q.slug, recordsOf(c, base)),
            as.firm(people.ownerQ, firms.q.id),
            bodyOf(route, own.q, q),
          );
          if (res.status !== 404) failures.push(`${keyOf(route)}: ${show(res)}`);
        }
        expect(failures).toEqual([]);
      },
      SWEEP_MS,
    );

    it(
      "a member of firm Q is refused firm P's records named in a body, in firm Q",
      async () => {
        const actor = as.firm(people.ownerQ, firms.q.id);
        const res = await bodySwaps(routes.filter(isFirmRoute), q, actor, firms.q.slug, own.q);
        expect(res.failures).toEqual([]);
        expect(res.sent).toBeGreaterThanOrEqual(bodyIdCount(isFirmRoute));
      },
      SWEEP_MS,
    );

    it(
      "a client of firm Q is refused firm P's records named in a body",
      async () => {
        const actor = as.client(q.client!);
        const res = await bodySwaps(routes.filter(isPortalRoute), q, actor, firms.q.slug, own.q);
        expect(res.failures).toEqual([]);
        expect(res.sent).toBeGreaterThanOrEqual(bodyIdCount(isPortalRoute));
      },
      SWEEP_MS,
    );

    it(
      "client Y is refused client X's records named in a body, in the same firm",
      async () => {
        const actor = as.client(peer.client!);
        const only = (record: string) => RECORDS[record]?.clientPrivate === true;
        const portal = routes.filter(isPortalRoute);
        const res = await bodySwaps(portal, peer, actor, firms.p.slug, own.p, only);
        expect(res.failures).toEqual([]);
        expect(res.sent).toBeGreaterThanOrEqual(bodyIdCount(isPortalRoute, only));
        expect(res.sent).toBeGreaterThan(0);
      },
      SWEEP_MS,
    );

    it("a client of firm P gets 404 at firm Q's portal, on every client route", async () => {
      const failures: string[] = [];
      for (const route of routes.filter(isPortalRoute).filter(ready)) {
        const c = CASES[keyOf(route)];
        const res = await call(
          route,
          fill(route, firms.q.slug, c ? recordsOf(c, base) : {}),
          as.client(base.client!),
          bodyOf(route, own.q, base),
        );
        if (res.status !== 404) failures.push(`${keyOf(route)}: ${show(res)}`);
      }
      expect(failures).toEqual([]);
    });

    it("client Y gets 404 on client X's records in the same firm", async () => {
      const failures: string[] = [];
      for (const route of routes.filter(isPortalRoute).filter(ready)) {
        const c = CASES[keyOf(route)];
        if (!c) continue;
        // Only another client's own records are walled off; a firm-wide record is not.
        if (!Object.values(c.params).some((key) => RECORDS[key]?.clientPrivate)) continue;
        const res = await call(
          route,
          fill(route, firms.p.slug, recordsOf(c, base)),
          as.client(people.clientY),
          bodyOf(route, own.p, base),
        );
        if (res.status !== 404) failures.push(`${keyOf(route)}: ${show(res)}`);
      }
      expect(failures).toEqual([]);
    });

    it("a client of firm P signed in at firm Q's portal is not a client there", async () => {
      const route = routes.find((r) => keyOf(r) === 'GET /api/v1/portal/:firmSlug/me')!;
      const res = await call(route, fill(route, firms.q.slug), as.client(base.client!));
      expect([401, 403, 404]).toContain(res.status);
      expect(JSON.stringify(res.body)).not.toContain(base.rec.client!);
    });

    it("no row of firm Q names a record of firm P's", async () => {
      const hits: string[] = [];
      const pIds = firmPIds();
      await runInScope(db, { kind: 'business', businessId: firms.q.id }, async (tx) => {
        for (const name of await businessTables()) {
          const rows = await tx.$queryRawUnsafe<{ t: string }[]>(
            `SELECT t::text AS t FROM "${name}" t WHERE business_id = $1::uuid`,
            firms.q.id,
          );
          for (const id of pIds)
            if (rows.some((r) => r.t.includes(id))) hits.push(`${name}: ${id}`);
        }
      });
      expect(hits).toEqual([]);
    });

    it("no refused request changed a row of firm P's", async () => {
      const after = await fingerprint();
      expect(Number(after.clients?.split(':')[0])).toBeGreaterThan(0);
      expect(after).toEqual(before);
    });
  });

  describe('lists, counts and search', () => {
    const privateIds = () =>
      Object.entries(base.rec)
        .filter(([key]) => RECORDS[key]?.clientPrivate)
        .map(([, id]) => id);

    it("firm Q's lists show none of firm P's records", async () => {
      const failures: string[] = [];
      let answered = 0;
      for (const route of routes.filter((r) => isFirmRoute(r) && r.method === 'GET')) {
        if (recordParams(route).length) continue;
        const res = await call(
          route,
          fill(route, firms.q.slug),
          as.firm(people.ownerQ, firms.q.id),
        );
        if (is2xx(res.status)) answered++;
        const ids = leaked(res, firmPIds());
        if (ids.length) failures.push(`${keyOf(route)}: ${ids.join(', ')}`);
      }
      expect(failures).toEqual([]);
      expect(answered).toBeGreaterThan(10);
    });

    it("client Y's portal lists show none of client X's records", async () => {
      const failures: string[] = [];
      let answered = 0;
      for (const route of routes.filter((r) => isPortalRoute(r) && r.method === 'GET')) {
        if (recordParams(route).length) continue;
        const res = await call(route, fill(route, firms.p.slug), as.client(people.clientY));
        if (is2xx(res.status)) answered++;
        const ids = leaked(res, privateIds());
        if (ids.length) failures.push(`${keyOf(route)}: ${ids.join(', ')}`);
      }
      expect(failures).toEqual([]);
      expect(answered).toBeGreaterThan(5);
    });

    it("the same lists do show firm P's and client X's own records (the check isn't empty)", async () => {
      const firmHits = new Set<string>();
      for (const route of routes.filter((r) => isFirmRoute(r) && r.method === 'GET')) {
        if (recordParams(route).length) continue;
        const res = await call(
          route,
          fill(route, firms.p.slug),
          as.firm(people.ownerP, firms.p.id),
        );
        for (const id of leaked(res, firmPIds())) firmHits.add(id);
      }
      const clientHits = new Set<string>();
      for (const route of routes.filter((r) => isPortalRoute(r) && r.method === 'GET')) {
        if (recordParams(route).length) continue;
        const res = await call(route, fill(route, firms.p.slug), as.client(base.client!));
        for (const id of leaked(res, privateIds())) clientHits.add(id);
      }
      expect(firmHits.has(base.rec.client!)).toBe(true);
      expect(clientHits.has(base.rec.engagement!)).toBe(true);
    });
  });

  describe('the Super Admin site', () => {
    const refused = (status: number) => [401, 403, 404].includes(status);
    const anyId = () => randomUUID();

    it('every Super Admin route refuses a firm Owner and a client', async () => {
      const failures: string[] = [];
      const adminRoutes = routes.filter(isAdminRoute);
      expect(adminRoutes.length).toBeGreaterThan(5);
      for (const route of adminRoutes) {
        const path = fillPath(
          route.path,
          { businessId: firms.p.id, firmSlug: firms.p.slug },
          anyId,
        );
        for (const actor of [as.firm(people.ownerP, firms.p.id), as.client(base.client!)]) {
          const res = await call(route, path, actor, {});
          if (!refused(res.status)) failures.push(`${keyOf(route)} as ${actor.pool}: ${show(res)}`);
        }
      }
      expect(failures).toEqual([]);
    });

    it('every firm and portal route refuses a Super Admin', async () => {
      const failures: string[] = [];
      for (const route of routes.filter((r) => isFirmRoute(r) || isPortalRoute(r)).filter(ready)) {
        const c = CASES[keyOf(route)];
        const path = fill(route, firms.p.slug, c ? recordsOf(c, base) : {});
        const actor = isPortalRoute(route) ? as.admin() : { ...as.admin(), firmId: firms.p.id };
        const res = await call(route, path, actor, bodyOf(route, own.p, base));
        if (!refused(res.status)) failures.push(`${keyOf(route)}: ${show(res)}`);
      }
      expect(failures).toEqual([]);
    });
  });

  it("a route in moduleOff is still off: 403 MODULE_OFF for firm P's Owner and client X", async () => {
    const failures: string[] = [];
    for (const route of routes.filter((r) => keyOf(r) in MODULE_OFF)) {
      const portal = isPortalRoute(route);
      const res = await call(
        route,
        fillPath(route.path, { firmSlug: firms.p.slug, ...fixedOf(route.path) }, () =>
          randomUUID(),
        ),
        portal ? as.client(base.client!) : as.firm(people.ownerP, firms.p.id),
      );
      const code = (res.body as { error?: { code?: string } }).error?.code;
      if (res.status !== 403 || code !== 'MODULE_OFF')
        failures.push(`${keyOf(route)}: ${show(res)}; if the module is on now, write its cases`);
    }
    expect(failures).toEqual([]);
  });

  it(
    "the body cases' control: firm Q's own people reach them with Q's own records",
    async () => {
      const me = routes.find((r) => keyOf(r) === 'GET /api/v1/portal/:firmSlug/me')!;
      expect((await call(me, fill(me, firms.q.slug), as.client(q.client!))).status).toBe(200);
      expect((await call(me, fill(me, firms.p.slug), as.client(peer.client!))).status).toBe(200);
      const failures: string[] = [];
      for (const route of routes.filter((r) => isFirmRoute(r) || isPortalRoute(r)).filter(ready)) {
        const c = CASES[keyOf(route)];
        if (!c?.bodyIds) continue;
        const keys = ['client', ...Object.values(c.params), ...Object.values(c.bodyIds)];
        const world = await buildWorld(keys, 'q');
        const res = await call(
          route,
          fill(route, firms.q.slug, recordsOf(c, world)),
          isPortalRoute(route) ? as.client(world.client!) : as.firm(people.ownerQ, firms.q.id),
          bodyOf(route, own.q, world),
        );
        const ok = c.expect === undefined ? is2xx(res.status) : res.status === c.expect;
        if (!ok) failures.push(`${keyOf(route)} (${c.file}): ${show(res)}`);
      }
      expect(failures).toEqual([]);
    },
    SWEEP_MS,
  );

  it("the positive control: firm P's Owner and client X reach every case", async () => {
    const failures: string[] = [];
    for (const route of routes.filter((r) => isFirmRoute(r) || isPortalRoute(r)).filter(ready)) {
      const c = CASES[keyOf(route)];
      if (!c) continue;
      // Reads share the base world; each write gets a fresh one, so no case sees another's write.
      const world =
        route.method === 'GET'
          ? base
          : await buildWorld([
              'client',
              ...Object.values(c.params),
              ...Object.values(c.bodyIds ?? {}),
            ]);
      const portal = isPortalRoute(route);
      const res = await call(
        route,
        fill(route, firms.p.slug, recordsOf(c, world)),
        portal ? as.client(world.client!) : as.firm(people.ownerP, firms.p.id),
        bodyOf(route, own.p, world),
      );
      const ok = c.expect === undefined ? is2xx(res.status) : res.status === c.expect;
      if (!ok) failures.push(`${keyOf(route)} (${c.file}): ${show(res)}`);
    }
    expect(failures).toEqual([]);
  }, 180_000);
});
