// Tax Planning Review 3 R02 (Rasel's approval, Dec 26; migration tax_plan_layouts): the plan's
// document as staff laid it out in the app. One working copy per plan (version NULL, the unique
// index is NULLS NOT DISTINCT), a frozen layout per kept version, content a JSON object of at most
// 512 KiB as text, the plan, kept version and member all the same firm's, and a firm never reads
// or changes another firm's layouts. Runs as the app role under RLS; catalog checks as the owner.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { connect, createTwoFirms, failure, type TwoFirms } from './r38-helpers.js';

const { owner, db } = connect(inject('dbUrls'));
let f: TwoFirms;
const A = () => db.forBusiness(f.firmA);
const B = () => db.forBusiness(f.firmB);
const FOREIGN_KEY = /foreign key|23503/i;
const UNIQUE = /unique constraint|23505/i;

const LAYOUT = { v: 1, logo: 'left', margins: 'normal', texts: {}, boxes: [], pictures: [] };

const plan = async (firm: 'A' | 'B' = 'A') => {
  const [scope, businessId, clientId] =
    firm === 'A' ? [A(), f.firmA, f.clientA] : [B(), f.firmB, f.clientB];
  return (
    await scope.taxPlan.create({
      data: { businessId, clientId, name: 'Plan (fake)', planYear: 2027 },
    })
  ).id;
};
const keep = (planId: string, version: number) =>
  A().taxPlanVersion.create({
    data: {
      businessId: f.firmA,
      planId,
      version,
      event: 'FINALIZED',
      taxYear: 2027,
      snapshot: { strategies: [] },
    },
  });
const layout = (planId: string, data: Record<string, unknown> = {}) =>
  A().taxPlanLayout.create({
    data: {
      businessId: f.firmA,
      planId,
      content: LAYOUT,
      updatedByUserId: f.memberA,
      ...data,
    },
  });

beforeAll(async () => {
  f = await createTwoFirms(owner, 't76lay');
});
afterAll(async () => {
  await Promise.all([owner.$disconnect(), db.disconnect()]);
});

describe('the migration', () => {
  it('makes the table with a nullable version, a JSON content and who saved it', async () => {
    const rows = await owner.$queryRawUnsafe<
      { c: string; type: string; nullable: string; def: string | null }[]
    >(
      `SELECT column_name AS c, data_type AS type, is_nullable AS nullable, column_default AS def
         FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'tax_plan_layouts'
        ORDER BY ordinal_position`,
    );
    expect(rows.map(({ c, type, nullable }) => [c, type, nullable])).toEqual([
      ['id', 'uuid', 'NO'],
      ['business_id', 'uuid', 'NO'],
      ['plan_id', 'uuid', 'NO'],
      ['version', 'integer', 'YES'],
      ['content', 'jsonb', 'NO'],
      ['updated_by_user_id', 'uuid', 'YES'],
      ['created_at', 'timestamp with time zone', 'NO'],
      ['updated_at', 'timestamp with time zone', 'NO'],
    ]);
  });

  it('keeps one layout per firm, plan and version, NULL versions included', async () => {
    const [index] = await owner.$queryRawUnsafe<{ indexdef: string }[]>(
      `SELECT indexdef FROM pg_indexes
        WHERE schemaname = current_schema() AND tablename = 'tax_plan_layouts'
          AND indexname = 'tax_plan_layouts_business_id_plan_id_version_key'`,
    );
    expect(index?.indexdef).toContain('UNIQUE INDEX');
    expect(index?.indexdef).toContain('(business_id, plan_id, version) NULLS NOT DISTINCT');
  });

  it('keys the plan, the kept version and the member to the same firm, RESTRICT on delete', async () => {
    const keys = await owner.$queryRawUnsafe<{ name: string; def: string; ondelete: string }[]>(
      `SELECT conname AS name, pg_get_constraintdef(oid) AS def, confdeltype::text AS ondelete
         FROM pg_constraint
        WHERE conrelid = 'tax_plan_layouts'::regclass AND contype = 'f'
        ORDER BY conname`,
    );
    expect(keys).toEqual([
      {
        name: 'tax_plan_layouts_business_id_plan_id_fkey',
        def: 'FOREIGN KEY (business_id, plan_id) REFERENCES tax_plans(business_id, id) ON UPDATE CASCADE ON DELETE RESTRICT',
        ondelete: 'r',
      },
      {
        name: 'tax_plan_layouts_business_id_plan_id_version_fkey',
        def: 'FOREIGN KEY (business_id, plan_id, version) REFERENCES tax_plan_versions(business_id, plan_id, version) ON UPDATE CASCADE ON DELETE RESTRICT',
        ondelete: 'r',
      },
      {
        name: 'tax_plan_layouts_business_id_updated_by_user_id_fkey',
        def: 'FOREIGN KEY (business_id, updated_by_user_id) REFERENCES memberships(business_id, user_id) ON UPDATE CASCADE ON DELETE RESTRICT',
        ondelete: 'r',
      },
    ]);
  });

  it('forces RLS with the firm policy, and lets the app update only the working copy', async () => {
    const [table] = await owner.$queryRawUnsafe<{ rls: boolean; forced: boolean }[]>(
      `SELECT relrowsecurity AS rls, relforcerowsecurity AS forced
         FROM pg_class WHERE oid = 'tax_plan_layouts'::regclass`,
    );
    expect(table).toEqual({ rls: true, forced: true });
    const policies = await owner.$queryRawUnsafe<
      { name: string; permissive: string; cmd: string; qual: string; check: string }[]
    >(
      `SELECT policyname AS name, permissive, cmd, qual, with_check AS check
         FROM pg_policies WHERE tablename = 'tax_plan_layouts' ORDER BY policyname`,
    );
    expect(policies).toEqual([
      {
        name: 'tax_plan_layouts_business',
        permissive: 'PERMISSIVE',
        cmd: 'ALL',
        qual: '(business_id = app_current_business_id())',
        check: '(business_id = app_current_business_id())',
      },
      {
        name: 'tax_plan_layouts_working_copy_only',
        permissive: 'RESTRICTIVE',
        cmd: 'UPDATE',
        qual: '(version IS NULL)',
        check: '(version IS NULL)',
      },
    ]);
    const grants = await owner.$queryRawUnsafe<{ privilege: string; granted: boolean }[]>(
      `SELECT p AS privilege, has_table_privilege('firmivra_app', 'tax_plan_layouts', p) AS granted
         FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p`,
    );
    expect(grants).toEqual([
      { privilege: 'SELECT', granted: true },
      { privilege: 'INSERT', granted: true },
      { privilege: 'UPDATE', granted: true },
      { privilege: 'DELETE', granted: false },
    ]);
  });
});

describe('the working copy', () => {
  it('is saved for the plan, read back, and saved over', async () => {
    const p = await plan();
    const made = await layout(p);
    expect(made).toMatchObject({
      businessId: f.firmA,
      planId: p,
      version: null,
      content: LAYOUT,
      updatedByUserId: f.memberA,
    });
    const content = { ...LAYOUT, margins: 'wide', texts: { title: 'Our plan for you (fake)' } };
    await A().taxPlanLayout.update({
      where: { id: made.id },
      data: { content, updatedByUserId: f.member2A },
    });
    await expect(
      A().taxPlanLayout.findFirstOrThrow({ where: { planId: p, version: null } }),
    ).resolves.toMatchObject({ content, updatedByUserId: f.member2A });
  });

  it('is one per plan: a second working copy is refused; another plan has its own', async () => {
    const p = await plan();
    await layout(p);
    expect(await failure(layout(p))).toMatch(UNIQUE);
    expect(await failure(layout(p, { version: null }))).toMatch(UNIQUE);
    const other = await plan();
    await expect(layout(other)).resolves.toMatchObject({ planId: other, version: null });
    await expect(A().taxPlanLayout.count({ where: { planId: p } })).resolves.toBe(1);
  });

  it('cannot become a kept version by an update', async () => {
    const p = await plan();
    await keep(p, 1);
    const working = await layout(p);
    expect(
      await failure(A().taxPlanLayout.update({ where: { id: working.id }, data: { version: 1 } })),
    ).toMatch(/row-level security/i);
  });

  it('holds a JSON object of at most 512 KiB as text', async () => {
    const p = await plan();
    for (const content of [[], 'text', 42]) {
      expect(await failure(layout(p, { content })), JSON.stringify(content)).toMatch(
        /tax_plan_layouts_content_check/,
      );
    }
    // jsonb's text is `{"t": "..."}`: 9 characters around the string.
    expect(await failure(layout(p, { content: { t: 'x'.repeat(524_288 - 8) } }))).toMatch(
      /tax_plan_layouts_content_check/,
    );
    await expect(layout(p, { content: { t: 'x'.repeat(524_288 - 9) } })).resolves.toMatchObject({
      planId: p,
    });
  });

  it("refuses another firm's plan, another firm's member and a plan that does not exist", async () => {
    const theirs = await plan('B');
    for (const planId of [theirs, randomUUID()])
      expect(await failure(layout(planId))).toMatch(FOREIGN_KEY);
    const p = await plan();
    expect(await failure(layout(p, { updatedByUserId: f.memberB }))).toMatch(FOREIGN_KEY);
  });

  it('is never deleted by the app', async () => {
    const p = await plan();
    await layout(p);
    expect(await failure(A().taxPlanLayout.deleteMany({ where: { planId: p } }))).toMatch(
      /permission denied/,
    );
  });
});

describe("a kept version's layout", () => {
  it('is frozen with a version the plan kept; one per version', async () => {
    const p = await plan();
    await keep(p, 1);
    await keep(p, 2);
    await layout(p);
    const first = await layout(p, { version: 1 });
    await expect(layout(p, { version: 2 })).resolves.toMatchObject({ version: 2 });
    expect(await failure(layout(p, { version: 1 }))).toMatch(UNIQUE);
    await expect(A().taxPlanLayout.count({ where: { planId: p } })).resolves.toBe(3);
    // The plan's kept version reads its layout back.
    await expect(
      A().taxPlanVersion.findFirstOrThrow({
        where: { planId: p, version: 1 },
        select: { layout: { select: { id: true } } },
      }),
    ).resolves.toEqual({ layout: { id: first.id } });
  });

  it('needs the version to exist for that plan', async () => {
    const p = await plan();
    const other = await plan();
    await keep(other, 1);
    for (const version of [1, 7])
      expect(await failure(layout(p, { version })), String(version)).toMatch(FOREIGN_KEY);
    expect(await failure(layout(other, { version: 0 }))).toMatch(/tax_plan_layouts_version_check/);
  });

  it('never changes after it is kept', async () => {
    const p = await plan();
    await keep(p, 1);
    const kept = await layout(p, { version: 1 });
    await expect(
      A().taxPlanLayout.updateMany({
        where: { id: kept.id },
        data: { content: { ...LAYOUT, margins: 'narrow' } },
      }),
    ).resolves.toEqual({ count: 0 });
    expect(
      await failure(A().taxPlanLayout.update({ where: { id: kept.id }, data: { version: null } })),
    ).not.toBe('');
    await expect(
      A().taxPlanLayout.findUniqueOrThrow({ where: { id: kept.id } }),
    ).resolves.toMatchObject({ version: 1, content: LAYOUT });
  });
});

describe('tenant isolation', () => {
  it("firm B neither reads nor changes firm A's layouts", async () => {
    const p = await plan();
    const mine = await layout(p, { content: { ...LAYOUT, texts: { title: 'A only (fake)' } } });
    // No WHERE at all: RLS alone keeps firm A's rows out.
    const seen = await B().taxPlanLayout.findMany();
    expect(seen.some((l) => l.id === mine.id || l.businessId === f.firmA)).toBe(false);
    await expect(B().taxPlanLayout.findMany({ where: { id: mine.id } })).resolves.toEqual([]);
    await expect(
      B().taxPlanLayout.updateMany({
        where: { id: mine.id },
        data: { content: LAYOUT, updatedByUserId: f.memberB },
      }),
    ).resolves.toEqual({ count: 0 });
    await expect(
      A().taxPlanLayout.findUniqueOrThrow({ where: { id: mine.id } }),
    ).resolves.toMatchObject({ content: { texts: { title: 'A only (fake)' } } });
  });

  it("firm B cannot write a layout as firm A, nor onto firm A's plan", async () => {
    const p = await plan();
    expect(
      await failure(
        B().taxPlanLayout.create({
          data: { businessId: f.firmA, planId: p, content: LAYOUT, updatedByUserId: f.memberA },
        }),
      ),
    ).toMatch(/row-level security/i);
    expect(
      await failure(
        B().taxPlanLayout.create({
          data: { businessId: f.firmB, planId: p, content: LAYOUT, updatedByUserId: f.memberB },
        }),
      ),
    ).toMatch(FOREIGN_KEY);
    await expect(A().taxPlanLayout.count({ where: { planId: p } })).resolves.toBe(0);
  });
});
