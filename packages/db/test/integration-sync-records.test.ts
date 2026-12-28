// Integration sync records (Integrations Review 3 R11): one row per record a sync handled, firm
// only, insert-only, and never a place for record content or a token.
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Prisma } from '../src/generated/prisma/client.js';
import { type Firm, r39Fixtures } from './r39-fixtures.js';

const { A, B, as, setup, close, outcome } = r39Fixtures(inject('dbUrls'));
type Record = Prisma.IntegrationSyncRecordUncheckedCreateInput;
const sync = new Map<Firm, { connectionId: string; runId: string }>();
let failedId = '';

const add = (f: Firm, data: Partial<Record> = {}) =>
  as(f).integrationSyncRecord.create({
    data: {
      businessId: f.id,
      ...sync.get(f)!,
      entity: 'invoices',
      externalId: 'INV-1',
      action: 'ADD',
      status: 'SUCCEEDED',
      ...data,
    },
  });
const fail = (f: Firm, data: Partial<Record> = {}) =>
  add(f, { status: 'FAILED', errorCode: 'record_invalid', ...data });

beforeAll(async () => {
  await setup();
  for (const f of [A, B]) {
    const { id: connectionId } = await as(f).integrationConnection.create({
      data: { businessId: f.id, provider: 'quickbooks_online' },
    });
    const { id: runId } = await as(f).integrationSyncRun.create({
      data: { businessId: f.id, connectionId, entity: 'invoices' },
    });
    sync.set(f, { connectionId, runId });
  }
  failedId = (await fail(A, { externalId: 'INV-2', errorMessage: 'Not accepted' })).id;
});
afterAll(close);

describe('row-level security', () => {
  it("hides another firm's records", async () => {
    await add(B);
    expect((await as(A).integrationSyncRecord.findMany()).map((r) => r.id)).toEqual([failedId]);
    const theirs = await as(B).integrationSyncRecord.findMany();
    expect(theirs).toHaveLength(1);
    expect(theirs[0]!.businessId).toBe(B.id);
    expect(await as(B).integrationSyncRecord.findUnique({ where: { id: failedId } })).toBeNull();
  });
  it('refuses a row written for another firm', async () => {
    const forA = as(B).integrationSyncRecord.create({
      data: {
        businessId: A.id,
        ...sync.get(A)!,
        entity: 'invoices',
        externalId: 'INV-9',
        action: 'ADD',
        status: 'SUCCEEDED',
      },
    });
    expect(await outcome(forA)).not.toBe('ok');
    expect(await as(A).integrationSyncRecord.count({ where: { externalId: 'INV-9' } })).toBe(0);
  });
  it("refuses another firm's run, connection or failed record", async () => {
    const a = sync.get(A)!;
    for (const link of [
      { runId: a.runId },
      { connectionId: a.connectionId },
      { retryOfId: failedId },
    ]) {
      expect(await outcome(add(B, link))).toMatch(/Foreign key/);
    }
  });
});

describe('a record', () => {
  it('names the failed record it retried, never itself', async () => {
    expect(await outcome(add(A, { externalId: 'INV-2', retryOfId: failedId }))).toBe('ok');
    const id = '01980000-0000-7000-8000-000000000001';
    expect(await outcome(add(A, { id, retryOfId: id }))).toMatch(/sync_records_values/);
  });
  it('has an error code exactly when it failed', async () => {
    for (const bad of [
      { status: 'FAILED' as const },
      { errorCode: 'record_invalid' },
      { errorMessage: 'Not accepted' },
      { status: 'FAILED' as const, errorCode: 'Not a code' },
    ]) {
      expect(await outcome(add(A, bad))).toMatch(/sync_records_values/);
    }
  });
  it('has an id on at least one side', async () => {
    expect(await outcome(add(A, { externalId: null }))).toMatch(/sync_records_values/);
    expect(await outcome(add(A, { externalId: null, localId: A.client }))).toBe('ok');
  });
  it('keeps an id, never a token or text', async () => {
    for (const externalId of [
      '',
      'x'.repeat(256),
      'Pat Example, 12 Main St',
      'eyJhbGciOiJIUzI1NiJ9.e30.x',
      'sk_live_abc123',
      'xoxb-1-2',
    ]) {
      expect(await outcome(add(A, { externalId }))).toMatch(/sync_records_values/);
    }
    expect(await outcome(fail(A, { errorMessage: 'x'.repeat(201) }))).toMatch(
      /sync_records_values/,
    );
    expect(await outcome(add(A, { externalId: 'x'.repeat(255) }))).toBe('ok');
  });
  it('is never changed or deleted', async () => {
    const where = { id: failedId };
    const change = as(A).integrationSyncRecord.update({ where, data: { errorCode: 'other' } });
    expect(await outcome(change)).toMatch(/permission denied/);
    expect(await outcome(as(A).integrationSyncRecord.delete({ where }))).toMatch(
      /permission denied/,
    );
  });
});
