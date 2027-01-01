// Services & Pricing live check (Dec 16): a Staff member's page sends about ten requests at once,
// and the permission check of each asks for the member's own cells. Requests that find no fresh
// copy share one read (one transaction) instead of opening one each; a failed read or one that a
// change made out of date is not kept. Stubbed database, no connection.
import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@firmivra/db';
import { PermissionGrantsService } from '../../src/roles/permission-grants.service.js';

type Row = { module: string; capability: string; granted: boolean };

/**
 * A database whose reads wait until released and then answer: the n-th read answers `answers[n]`
 * (the last one again after that).
 */
function stubDatabase(...answers: Row[][]) {
  const pending: { resolve: () => void; reject: (e: Error) => void }[] = [];
  let calls = 0;
  const withScope = vi.fn((_scope: unknown, fn: (tx: unknown) => Promise<Row[]>) => {
    const rows = answers[Math.min(calls, answers.length - 1)] ?? [];
    calls += 1;
    const findMany = vi.fn().mockResolvedValue(rows);
    const tx = {
      memberPermission: { findMany },
      rolePermission: { findMany },
      customRolePermission: { findMany },
    };
    return new Promise<void>((resolve, reject) => pending.push({ resolve, reject })).then(() =>
      fn(tx),
    );
  });
  return {
    database: { withScope } as unknown as Database,
    withScope,
    /** Lets read `n` (from 0) answer, or every waiting read. */
    release: (n?: number) =>
      n === undefined ? pending.forEach((p) => p.resolve()) : pending[n]?.resolve(),
    fail: () => pending.forEach((p) => p.reject(new Error('Fake: database busy'))),
  };
}

const B = 'b1';
const USER = 'u1';
const ROW: Row = { module: 'CLIENTS', capability: 'EDIT', granted: false };

describe('PermissionGrantsService shares one read among requests that arrive together', () => {
  it("a page's ten requests of one member open one transaction, and all get the same answer", async () => {
    const db = stubDatabase([ROW]);
    const grants = new PermissionGrantsService(db.database);
    const asks = Array.from({ length: 10 }, (_, i) =>
      grants.memberCell(B, USER, i % 2 ? 'CLIENTS' : 'SERVICES_PRICING', i % 2 ? 'EDIT' : 'VIEW'),
    );
    expect(db.withScope).toHaveBeenCalledTimes(1);
    db.release();
    const answers = await Promise.all(asks);
    expect(answers.filter((a) => a === false)).toHaveLength(5);
    expect(answers.filter((a) => a === undefined)).toHaveLength(5);
    // Kept: the next request reads no more.
    await expect(grants.memberCell(B, USER, 'CLIENTS', 'EDIT')).resolves.toBe(false);
    expect(db.withScope).toHaveBeenCalledTimes(1);
  });

  it('shares the role grid and a custom role grid the same way, each under its own key', async () => {
    const db = stubDatabase([{ module: 'SERVICES_PRICING', capability: 'VIEW', granted: true }]);
    const grants = new PermissionGrantsService(db.database);
    const role = [
      grants.can(B, 'BOOKKEEPER', 'SERVICES_PRICING', 'VIEW'),
      grants.changes(B, 'BOOKKEEPER'),
    ];
    const custom = [
      grants.customCell(B, 'c1', 'SERVICES_PRICING', 'VIEW'),
      grants.customCell(B, 'c1', 'CLIENTS', 'VIEW'),
    ];
    expect(db.withScope).toHaveBeenCalledTimes(2);
    db.release();
    expect(await role[0]).toBe(true);
    expect(await custom[0]).toBe(true);
    expect(await custom[1]).toBeUndefined();
  });

  it('a failed read fails the requests that waited for it, and the next request reads again', async () => {
    const db = stubDatabase([ROW]);
    const grants = new PermissionGrantsService(db.database);
    const asks = [
      grants.memberCell(B, USER, 'CLIENTS', 'EDIT'),
      grants.memberCell(B, USER, 'CLIENTS', 'VIEW'),
    ];
    expect(db.withScope).toHaveBeenCalledTimes(1);
    db.fail();
    for (const ask of asks) await expect(ask).rejects.toThrow('Fake: database busy');
    const again = grants.memberCell(B, USER, 'CLIENTS', 'EDIT');
    expect(db.withScope).toHaveBeenCalledTimes(2);
    db.release(1);
    await expect(again).resolves.toBe(false);
  });

  it('a change saved while a read is under way: later requests read again, the old read is not kept', async () => {
    const db = stubDatabase([ROW], [{ ...ROW, granted: true }]);
    const grants = new PermissionGrantsService(db.database);
    const before = grants.memberCell(B, USER, 'CLIENTS', 'EDIT');
    grants.invalidateMember(B);
    const after = grants.memberCell(B, USER, 'CLIENTS', 'EDIT');
    expect(db.withScope).toHaveBeenCalledTimes(2);
    // The read after the change answers first; the older one answers last.
    db.release(1);
    await expect(after).resolves.toBe(true);
    db.release(0);
    await expect(before).resolves.toBe(false);
    // What is kept is the newer read: no third read, and the saved change.
    await expect(grants.memberCell(B, USER, 'CLIENTS', 'EDIT')).resolves.toBe(true);
    expect(db.withScope).toHaveBeenCalledTimes(2);
  });
});
