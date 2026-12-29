// Integrations Review 3 (R11): which result belongs to which failed record, and what is kept of it.
import { describe, expect, it, vi } from 'vitest';
import type { TxClient } from '@firmivra/db';
import type { AdapterRecordResult } from '../../src/integrations/provider-adapter.js';
import {
  matchRetry,
  type RecordRow,
  recordErrorMessage,
  saveRecords,
} from '../../src/integrations/sync-records.js';

const run = { id: 'run', businessId: 'firm', connectionId: 'conn', entity: 'invoices' };
const LOCAL = '0199c0e0-0a00-7000-8000-000000000001';
const waiting = (id: string, externalId: string | null = id) => ({
  id,
  externalId,
  localId: null,
  action: 'ADD' as const,
});

async function saved(results: RecordRow[]) {
  const createMany = vi.fn((_: { data: Record<string, unknown>[] }) => Promise.resolve());
  const leftOut = await saveRecords(
    { integrationSyncRecord: { createMany } } as unknown as TxClient,
    run,
    results,
  );
  return { leftOut, batches: createMany.mock.calls.map(([{ data }]) => data) };
}

describe('matchRetry', () => {
  it('answers for exactly the records it was given', () => {
    expect(
      matchRetry(
        [waiting('a'), waiting('b'), waiting('c')],
        [
          { recordId: 'b', action: 'ADD', errorCode: 'record_conflict' },
          { recordId: 'a', action: 'UPDATE', localId: LOCAL },
          { recordId: 'other', action: 'ADD' },
        ],
      ),
    ).toEqual([
      { externalId: 'a', localId: LOCAL, action: 'UPDATE', retryOfId: 'a' },
      {
        externalId: 'b',
        localId: null,
        action: 'ADD',
        errorCode: 'record_conflict',
        retryOfId: 'b',
      },
      // No answer is no success.
      { externalId: 'c', localId: null, action: 'ADD', errorCode: 'sync_failed', retryOfId: 'c' },
    ]);
  });
  it('takes the id the provider gave the record, never one that is not an id', () => {
    const one = (externalId: string) =>
      matchRetry([waiting('a', 'old')], [{ recordId: 'a', action: 'ADD', externalId }])[0];
    expect(one('new')?.externalId).toBe('new');
    expect(one('Pat Example')?.externalId).toBe('old');
  });
});

describe('saveRecords', () => {
  it('keeps ids, a known code and our own message', async () => {
    const { leftOut, batches } = await saved([
      { externalId: 'INV-1', localId: LOCAL, action: 'UPDATE' },
      { externalId: 'INV-2', action: 'ADD', errorCode: 'record_missing', retryOfId: 'x' },
      { externalId: 'INV-3', action: 'ADD', errorCode: 'constructor' as never },
    ]);
    expect(leftOut).toBe(0);
    expect(batches[0]).toEqual([
      {
        ...{ businessId: 'firm', connectionId: 'conn', runId: 'run', entity: 'invoices' },
        ...{ externalId: 'INV-1', localId: LOCAL, action: 'UPDATE', status: 'SUCCEEDED' },
        ...{ errorCode: null, errorMessage: null, retryOfId: null },
      },
      expect.objectContaining({
        status: 'FAILED',
        errorCode: 'record_missing',
        errorMessage: 'The record no longer exists on the other side',
        retryOfId: 'x',
      }),
      expect.objectContaining({
        errorCode: 'sync_failed',
        errorMessage: recordErrorMessage('sync_failed'),
      }),
    ]);
  });
  it('leaves out a record with no usable id: text, a token, or none', async () => {
    const bad: AdapterRecordResult[] = [
      { externalId: 'Pat Example, 12 Main St', action: 'ADD' },
      { externalId: 'eyJhbGciOiJIUzI1NiJ9.e30.x', action: 'ADD' },
      { externalId: 'x'.repeat(256), action: 'ADD' },
      { localId: 'not-a-uuid', action: 'ADD' },
      { action: 'SKIP' },
    ];
    expect(await saved(bad)).toEqual({ leftOut: 5, batches: [] });
  });
  it('saves a large sync in batches', async () => {
    const many = Array.from({ length: 2_500 }, (_, i) => ({
      externalId: `INV-${i}`,
      action: 'ADD' as const,
    }));
    expect((await saved(many)).batches.map((b) => b.length)).toEqual([1_000, 1_000, 500]);
  });
});
