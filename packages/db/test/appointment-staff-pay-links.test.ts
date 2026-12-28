// Client Portal Review 3 R16 and R10 (approved Dec 27): appointment_type_staff (who clients can book
// for a type) and invoice_pay_links (an invoice email's link, by its token's hash). Both belong to
// one firm, whole: the type, invoice and members are the same firm's, and another firm never reads or
// changes them. A link lasts 30 days at most and is only ever revoked, once. Runs as the app role
// under RLS; catalog checks as the owner.
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { connect, createTwoFirms, failure, type TwoFirms } from './r38-helpers.js';

const { owner, db } = connect(inject('dbUrls'));
let f: TwoFirms;
const A = () => db.forBusiness(f.firmA);
const B = () => db.forBusiness(f.firmB);
const FOREIGN_KEY = /foreign key|23503/i;
const UNIQUE = /unique constraint|23505/i;
const DENIED = /permission denied|42501/i;
const RLS = /row-level security|42501/i;
const DAY = 86_400_000;

const hash = () => createHash('sha256').update(randomUUID()).digest('hex');
let n = 0;
const type = async (firm: 'A' | 'B' = 'A') => {
  const [scope, businessId] = firm === 'A' ? [A(), f.firmA] : [B(), f.firmB];
  return (
    await scope.appointmentType.create({
      data: { businessId, name: `Consult ${++n} (fake)`, durationMinutes: 30 },
    })
  ).id;
};
const invoice = async (firm: 'A' | 'B' = 'A') => {
  const [scope, businessId, clientId] =
    firm === 'A' ? [A(), f.firmA, f.clientA] : [B(), f.firmB, f.clientB];
  return (await scope.invoice.create({ data: { businessId, clientId, number: `INV-T72-${++n}` } }))
    .id;
};
const assign = (appointmentTypeId: string, userId: string, businessId = f.firmA) =>
  A().appointmentTypeStaff.create({ data: { businessId, appointmentTypeId, userId } });
const link = (invoiceId: string, data: Record<string, unknown> = {}) =>
  A().invoicePayLink.create({
    data: {
      businessId: f.firmA,
      invoiceId,
      tokenHash: hash(),
      expiresAt: new Date(Date.now() + 7 * DAY),
      createdByUserId: f.memberA,
      ...data,
    },
  });

beforeAll(async () => {
  f = await createTwoFirms(owner, 't72db');
});
afterAll(async () => {
  await Promise.all([owner.$disconnect(), db.disconnect()]);
});

describe('both tables', () => {
  it.each([
    ['appointment_type_staff', { SELECT: true, INSERT: true, UPDATE: false, DELETE: true }],
    ['invoice_pay_links', { SELECT: true, INSERT: true, UPDATE: true, DELETE: false }],
  ])('%s: RLS is forced, with only the grants it needs', async (table, grants) => {
    const [row] = await owner.$queryRawUnsafe<{ rls: boolean; forced: boolean }[]>(
      `SELECT relrowsecurity AS rls, relforcerowsecurity AS forced
         FROM pg_class WHERE oid = '${table}'::regclass`,
    );
    expect(row).toEqual({ rls: true, forced: true });
    const rows = await owner.$queryRawUnsafe<{ p: string; granted: boolean }[]>(
      `SELECT p, has_table_privilege('firmivra_app', '${table}', p) AS granted
         FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p`,
    );
    expect(Object.fromEntries(rows.map((r) => [r.p, r.granted]))).toEqual(grants);
  });
});

describe('appointment_type_staff (R16)', () => {
  it('adds and removes a type’s staff, each member once', async () => {
    const id = await type();
    await assign(id, f.memberA);
    await assign(id, f.member2A);
    expect(await failure(assign(id, f.memberA))).toMatch(UNIQUE);
    const read = await A().appointmentType.findFirstOrThrow({
      where: { id },
      select: { staff: { select: { userId: true } } },
    });
    expect(read.staff.map((s) => s.userId).sort()).toEqual([f.memberA, f.member2A].sort());
    await A().appointmentTypeStaff.deleteMany({
      where: { appointmentTypeId: id, userId: f.memberA },
    });
    expect(await A().appointmentTypeStaff.count({ where: { appointmentTypeId: id } })).toBe(1);
  });

  it('takes only the firm’s own type and members', async () => {
    const [ours, theirs] = [await type(), await type('B')];
    expect(await failure(assign(ours, f.memberB))).toMatch(FOREIGN_KEY);
    expect(await failure(assign(theirs, f.memberA))).toMatch(FOREIGN_KEY);
    expect(await failure(assign(theirs, f.memberB, f.firmB))).toMatch(RLS);
  });

  it('is invisible to another firm, which can remove nothing', async () => {
    const id = await type();
    await assign(id, f.memberA);
    const where = { appointmentTypeId: id };
    expect(await B().appointmentTypeStaff.findMany({ where })).toEqual([]);
    expect((await B().appointmentTypeStaff.deleteMany({ where })).count).toBe(0);
    expect(await A().appointmentTypeStaff.count({ where })).toBe(1);
  });
});

describe('invoice_pay_links (R10, N1)', () => {
  it('caps a link at 30 days by the database’s clock, and starts it unrevoked', async () => {
    const id = await invoice();
    const long = await link(id, {
      expiresAt: new Date(Date.now() + 400 * DAY),
      createdAt: new Date(Date.now() + 300 * DAY),
      revokedAt: new Date(),
      revokedByUserId: f.memberA,
    });
    expect(long.expiresAt.getTime() - long.createdAt.getTime()).toBe(30 * DAY);
    expect(Math.abs(long.createdAt.getTime() - Date.now())).toBeLessThan(DAY);
    expect([long.revokedAt, long.revokedByUserId]).toEqual([null, null]);
    // A shorter one keeps its own time, and a scheduled invoice has no sender.
    const expiresAt = new Date(Date.now() + 2 * DAY);
    const short = await link(id, { expiresAt, createdByUserId: null });
    expect(short.expiresAt).toEqual(expiresAt);
    expect(await failure(link(id, { expiresAt: new Date(Date.now() - DAY) }))).toMatch(
      /invoice_pay_links_expires_at_check/,
    );
  });

  it('keeps only a SHA-256 hash, once per firm', async () => {
    const id = await invoice();
    for (const tokenHash of ['a-plain-token', hash().toUpperCase(), hash().slice(1)]) {
      expect(await failure(link(id, { tokenHash }))).toMatch(/invoice_pay_links_token_hash_check/);
    }
    const { tokenHash } = await link(id);
    expect(await failure(link(id, { tokenHash }))).toMatch(UNIQUE);
  });

  it('is revoked once, by the database’s clock, and never changes otherwise', async () => {
    const [id, other] = [await invoice(), await invoice()];
    const made = await link(id);
    const change = (data: Record<string, unknown>) =>
      A().invoicePayLink.update({ where: { id: made.id }, data });
    for (const data of [
      { invoiceId: other },
      { tokenHash: hash() },
      { expiresAt: new Date(Date.now() + 8 * DAY) },
      { createdByUserId: f.member2A },
      { createdAt: new Date(0) },
    ]) {
      expect(await failure(change(data))).toMatch(/never changes its invoice, token or expiry/);
    }
    expect(await failure(change({ revokedByUserId: f.memberA }))).toMatch(
      /invoice_pay_links_revoked_check/,
    );
    const revoked = await change({ revokedAt: new Date(0), revokedByUserId: f.memberA });
    expect(Math.abs((revoked.revokedAt?.getTime() ?? 0) - Date.now())).toBeLessThan(DAY);
    for (const data of [
      { revokedAt: null, revokedByUserId: null },
      { revokedByUserId: f.member2A },
    ]) {
      expect(await failure(change(data))).toMatch(/a revoked link stays revoked/);
    }
    expect(await failure(A().invoicePayLink.deleteMany({ where: { id: made.id } }))).toMatch(
      DENIED,
    );
  });

  it('takes only the firm’s own invoice and members', async () => {
    const [ours, theirs] = [await invoice(), await invoice('B')];
    expect(await failure(link(theirs))).toMatch(FOREIGN_KEY);
    expect(await failure(link(ours, { createdByUserId: f.memberB }))).toMatch(FOREIGN_KEY);
    expect(
      await failure(link(theirs, { businessId: f.firmB, createdByUserId: f.memberB })),
    ).toMatch(RLS);
    const { id } = await link(ours);
    expect(
      await failure(
        A().invoicePayLink.update({
          where: { id },
          data: { revokedAt: new Date(), revokedByUserId: f.memberB },
        }),
      ),
    ).toMatch(FOREIGN_KEY);
  });

  it('is invisible to another firm, which can revoke nothing', async () => {
    const { id, tokenHash } = await link(await invoice());
    expect(await B().invoicePayLink.findMany({ where: { tokenHash } })).toEqual([]);
    const tried = await B().invoicePayLink.updateMany({
      where: { id },
      data: { revokedAt: new Date() },
    });
    expect(tried.count).toBe(0);
    expect((await A().invoicePayLink.findFirstOrThrow({ where: { id } })).revokedAt).toBeNull();
  });
});
