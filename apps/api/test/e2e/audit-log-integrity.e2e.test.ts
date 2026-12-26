// End-to-end: Audit Log Review 3 (firmivra-team #82), on synthetic data only. AL-R13: an audit
// entry cannot be changed, removed, emptied, backdated or planted in another firm's log by the
// app, checked in the database itself as the app's own role (its grants, its attributes, the
// table's row-level security and the functions it may run), by every statement and Prisma call
// that would change history, and through the API, which has no route that changes an entry.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, type Prisma, runInScope, type TxClient } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const ownerA = { id: randomUUID(), email: `alint-owner-a-${run}@alint.test` };
const firms = {} as Record<'a' | 'b', string>;
const entryId = randomUUID();
const DAY = 24 * 60 * 60_000;

let app: INestApplication;

const owner = () => createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);

/** One statement as the app's database role in firm A's scope, in its own transaction. */
async function asApp<T>(fn: (tx: TxClient) => Promise<T>): Promise<T> {
  const db = createPrismaClient(fx.appUrl, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(db, { kind: 'business', businessId: firms.a }, fn);
  } finally {
    await db.$disconnect();
  }
}

/** The entry as the owner role reads it (every column). */
async function stored(id = entryId) {
  const db = owner();
  const row = await runInScope(db, { kind: 'business', businessId: firms.a }, (tx) =>
    tx.auditLog.findUnique({ where: { id } }),
  );
  await db.$disconnect();
  return row;
}

beforeAll(async () => {
  const db = owner();
  await runInScope(db, { kind: 'platform' }, async (tx) => {
    await tx.user.create({
      data: {
        id: ownerA.id,
        cognitoSub: ownerA.id,
        pool: 'STAFF',
        email: ownerA.email,
        name: 'Fake owner',
      },
    });
    for (const key of ['a', 'b'] as const) {
      const slug = `alint-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: slug, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  await runInScope(db, { kind: 'business', businessId: firms.a }, async (tx) => {
    await tx.membership.create({
      data: { businessId: firms.a, userId: ownerA.id, role: 'OWNER', status: 'ACTIVE' },
    });
    await tx.auditLog.create({
      data: {
        id: entryId,
        businessId: firms.a,
        actorUserId: ownerA.id,
        action: 'alint.written',
        entityType: 'al_integrity',
        entityId: 'kept',
        metadata: { note: 'as written' },
        ip: '203.0.113.70',
        createdAt: new Date(Date.now() - 400 * DAY),
      },
    });
  });
  await db.$disconnect();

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
  await app?.close();
});

describe('AL-R13: audit history integrity', () => {
  it('the app’s role holds only SELECT and INSERT on audit_logs, and UPDATE on no column', async () => {
    const privileges = await asApp((tx) =>
      tx.$queryRawUnsafe<{ privilege: string; held: boolean }[]>(
        `SELECT p AS privilege, has_table_privilege('audit_logs', p) AS held
           FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) AS p`,
      ),
    );
    expect(Object.fromEntries(privileges.map((r) => [r.privilege, r.held]))).toEqual({
      SELECT: true,
      INSERT: true,
      UPDATE: false,
      DELETE: false,
      TRUNCATE: false,
      REFERENCES: false,
      TRIGGER: false,
    });
    const updatable = await asApp((tx) =>
      tx.$queryRawUnsafe<{ attname: string }[]>(
        `SELECT attname FROM pg_attribute
          WHERE attrelid = 'audit_logs'::regclass AND attnum > 0 AND NOT attisdropped
            AND has_column_privilege('audit_logs', attname, 'UPDATE')`,
      ),
    );
    expect(updatable).toEqual([]);
  });

  it('the role cannot step around the walls: no superuser, no RLS bypass, not the owner', async () => {
    const [role] = await asApp((tx) =>
      tx.$queryRawUnsafe<
        {
          user: string;
          super: boolean;
          bypass: boolean;
          owns: boolean;
          rls: boolean;
          forced: boolean;
        }[]
      >(
        `SELECT current_user::text AS user, r.rolsuper AS super, r.rolbypassrls AS bypass,
                pg_has_role(current_user, c.relowner, 'MEMBER') AS owns,
                c.relrowsecurity AS rls, c.relforcerowsecurity AS forced
           FROM pg_roles r, pg_class c
          WHERE r.rolname = current_user AND c.oid = 'audit_logs'::regclass`,
      ),
    );
    // The role the database stamps entry times for (audit_logs_stamp).
    expect(role).toEqual({
      user: 'firmivra_app',
      super: false,
      bypass: false,
      owns: false,
      rls: true,
      forced: true,
    });
    // Row-level security has rules to read and add entries, none to change or remove one.
    const commands = await asApp((tx) =>
      tx.$queryRawUnsafe<{ cmd: string }[]>(
        `SELECT DISTINCT cmd FROM pg_policies WHERE tablename = 'audit_logs' ORDER BY cmd`,
      ),
    );
    expect(commands.map((r) => r.cmd)).toEqual(['INSERT', 'SELECT']);
  });

  it('no function the role may run changes or removes entries on its behalf', async () => {
    // A SECURITY DEFINER function runs as its owner: none the app may call updates, deletes or
    // empties audit rows (the support and module functions only add them).
    const risky = await asApp((tx) =>
      tx.$queryRawUnsafe<{ name: string }[]>(
        `SELECT p.oid::regprocedure::text AS name
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND p.prosecdef
            AND has_function_privilege(p.oid, 'EXECUTE')
            AND p.prosrc ~* '(update\\s+(public\\.)?"?audit_logs|delete\\s+from\\s+(public\\.)?"?audit_logs|delete\\s+from\\s+%I|truncate)'
          ORDER BY 1`,
      ),
    );
    expect(risky).toEqual([]);
    // The owner's ops tool that removes a whole firm on dev (demo unseed) is not the app's.
    const [ops] = await asApp((tx) =>
      tx.$queryRawUnsafe<{ can: boolean }[]>(
        `SELECT has_function_privilege('app_delete_business_data(uuid, uuid[])', 'EXECUTE') AS can`,
      ),
    );
    expect(ops).toEqual({ can: false });
  });

  it('every statement that would change, remove or empty history is refused; the entry stays', async () => {
    const before = await stored();
    expect(before).not.toBeNull();
    const refused: [string, (tx: TxClient) => Promise<unknown>][] = [
      ...[
        `UPDATE audit_logs SET metadata = '{}' WHERE id = '${entryId}'`,
        `UPDATE audit_logs SET created_at = now() WHERE id = '${entryId}'`,
        `UPDATE audit_logs SET actor_user_id = NULL, action = 'changed' WHERE id = '${entryId}'`,
        `DELETE FROM audit_logs WHERE id = '${entryId}'`,
        // A purge of everything older than the default view.
        `DELETE FROM audit_logs WHERE created_at < now() - interval '30 days'`,
        'TRUNCATE audit_logs',
        // Overwriting an entry by writing one with its id.
        `INSERT INTO audit_logs (id, business_id, action, entity_type)
           VALUES ('${entryId}', '${firms.a}', 'changed', 'al_integrity')
           ON CONFLICT (id) DO UPDATE SET action = 'changed'`,
        // Lifting the database's own rules.
        'ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_stamp',
        'ALTER TABLE audit_logs NO FORCE ROW LEVEL SECURITY',
        'ALTER TABLE audit_logs DISABLE ROW LEVEL SECURITY',
        'DROP TABLE audit_logs',
      ].map((sql): [string, (tx: TxClient) => Promise<unknown>] => [
        sql,
        (tx) => tx.$executeRawUnsafe(sql),
      ]),
      [
        'prisma auditLog.update',
        (tx) => tx.auditLog.update({ where: { id: entryId }, data: { action: 'changed' } }),
      ],
      [
        'prisma auditLog.updateMany',
        (tx) => tx.auditLog.updateMany({ data: { metadata: {} as Prisma.InputJsonValue } }),
      ],
      ['prisma auditLog.delete', (tx) => tx.auditLog.delete({ where: { id: entryId } })],
      ['prisma auditLog.deleteMany', (tx) => tx.auditLog.deleteMany({})],
      [
        'prisma auditLog.upsert',
        (tx) =>
          tx.auditLog.upsert({
            where: { id: entryId },
            create: { businessId: firms.a, action: 'changed', entityType: 'al_integrity' },
            update: { action: 'changed' },
          }),
      ],
    ];
    for (const [what, attempt] of refused) {
      await expect(asApp(attempt), what).rejects.toThrow(/permission denied|must be owner/i);
    }
    expect(await stored()).toEqual(before);
  });

  it('a new entry cannot be backdated or written into another firm’s log', async () => {
    const backdated = randomUUID();
    await asApp((tx) =>
      tx.auditLog.create({
        data: {
          id: backdated,
          businessId: firms.a,
          action: 'alint.backdated',
          entityType: 'al_integrity',
          createdAt: new Date(Date.now() - 3 * 365 * DAY),
        },
      }),
    );
    // The database stamps the time it was written, whatever the app sent.
    const [fresh] = await asApp((tx) =>
      tx.$queryRawUnsafe<{ fresh: boolean }[]>(
        `SELECT created_at > now() - interval '5 minutes' AS fresh FROM audit_logs WHERE id = '${backdated}'`,
      ),
    );
    expect(fresh).toEqual({ fresh: true });
    await expect(
      asApp((tx) =>
        tx.auditLog.create({
          data: { businessId: firms.b, action: 'alint.planted', entityType: 'al_integrity' },
        }),
      ),
    ).rejects.toThrow(/row-level security/i);
    const db = owner();
    const planted = await runInScope(db, { kind: 'business', businessId: firms.b }, (tx) =>
      tx.auditLog.count({ where: { businessId: firms.b, action: 'alint.planted' } }),
    );
    await db.$disconnect();
    expect(planted).toBe(0);
  });

  it('the API has no route that changes, removes or adds an entry', async () => {
    const before = await stored();
    const token = (
      (
        await request(app.getHttpServer())
          .post('/api/v1/dev/token')
          .set('x-forwarded-for', '198.21.0.1, 10.0.0.5')
          .send({ email: ownerA.email })
          .expect(200)
      ).body as { token: string }
    ).token;
    const paths = [
      '/api/v1/business/audit-log',
      `/api/v1/business/audit-log/${entryId}`,
      '/api/v1/business/audit-log/export',
      `/api/v1/admin/firms/${firms.a}/audit-log`,
      `/api/v1/admin/firms/${firms.a}/audit-log/${entryId}`,
    ];
    for (const path of paths) {
      for (const method of ['post', 'put', 'patch', 'delete'] as const) {
        const res = await request(app.getHttpServer())
          [method](path)
          .set('authorization', `Bearer ${token}`)
          .set('x-business-id', firms.a)
          .set('x-forwarded-for', '198.21.0.2, 10.0.0.5')
          .send({ action: 'changed', metadata: {} });
        expect(res.status, `${method.toUpperCase()} ${path}`).toBe(404);
      }
    }
    expect(await stored()).toEqual(before);
  });
});
