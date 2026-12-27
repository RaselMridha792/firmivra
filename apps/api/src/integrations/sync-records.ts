import type { Prisma, TxClient } from '@firmivra/db';
import type {
  AdapterRecordErrorCode,
  AdapterRecordResult,
  AdapterRetryRecord,
  AdapterRetryResult,
} from './provider-adapter.js';

// Integrations Review 3 (R11): the result of each record of a sync (`integration_sync_records`),
// and which failed ones are still to send again. Ids, codes and our own fixed messages only: what
// a provider says about a record never reaches the database.

/** Rows per insert: Postgres takes at most 65,535 values in one statement. */
const CHUNK = 1_000;
/** As the database checks them: an id has no spaces and never looks like a token or a key. */
const EXTERNAL_ID = /^[!-~]{1,255}$/;
const TOKEN_LIKE = /^(sk_|pk_|rk_|whsec|xox[a-z]-|gh[ps]_|eyJ|[Bb]earer)/;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const MESSAGES = {
  record_invalid: 'The provider did not accept this record',
  record_missing: 'The record no longer exists on the other side',
  record_conflict: 'The record was changed on both sides',
  permission_missing: 'A permission is missing for this record',
  rate_limited: 'The provider was limiting requests',
  provider_outage: 'The provider did not answer for this record',
  sync_failed: 'This record could not be synced',
} satisfies { [code in AdapterRecordErrorCode]: string };

const knownCode = (code: string): AdapterRecordErrorCode =>
  Object.hasOwn(MESSAGES, code) ? (code as AdapterRecordErrorCode) : 'sync_failed';
export const recordErrorMessage = (code: string): string => MESSAGES[knownCode(code)];

const usableExternalId = (id: string | null | undefined): string | null =>
  id && EXTERNAL_ID.test(id) && !TOKEN_LIKE.test(id) ? id : null;
const usableLocalId = (id: string | null | undefined): string | null =>
  id && UUID.test(id) ? id : null;

/** A sync run, as far as its records need it. */
export interface RecordRun {
  id: string;
  businessId: string;
  connectionId: string;
  entity: string;
}

/** A result to save; one from a retry names the failed record it retried. */
export type RecordRow = AdapterRecordResult & { retryOfId?: string };

/**
 * Saves one row per record of a run, in the transaction that finishes the run. A record without an
 * id we can keep is left out (it could not be found again); returns how many were.
 */
export async function saveRecords(
  tx: TxClient,
  run: RecordRun,
  results: readonly RecordRow[],
): Promise<number> {
  const rows: Prisma.IntegrationSyncRecordCreateManyInput[] = [];
  for (const r of results) {
    const externalId = usableExternalId(r.externalId);
    const localId = usableLocalId(r.localId);
    if (!externalId && !localId) continue;
    const errorCode = r.errorCode ? knownCode(r.errorCode) : null;
    rows.push({
      businessId: run.businessId,
      connectionId: run.connectionId,
      runId: run.id,
      entity: run.entity,
      externalId,
      localId,
      action: r.action,
      status: errorCode ? 'FAILED' : 'SUCCEEDED',
      errorCode,
      errorMessage: errorCode ? MESSAGES[errorCode] : null,
      retryOfId: r.retryOfId ?? null,
    });
  }
  for (let i = 0; i < rows.length; i += CHUNK)
    await tx.integrationSyncRecord.createMany({ data: rows.slice(i, i + CHUNK) });
  return results.length - rows.length;
}

/**
 * The failed records of a run that are still to send: not retried yet (a retry that failed again is
 * retried from its own run), and not synced by a later run of the connection.
 */
export function recordsToRetry(tx: TxClient, run: RecordRun): Promise<AdapterRetryRecord[]> {
  return tx.$queryRaw<AdapterRetryRecord[]>`
    SELECT r.id, r.external_id AS "externalId", r.local_id AS "localId", r.action::text AS action
      FROM integration_sync_records r
     WHERE r.business_id = ${run.businessId}::uuid AND r.run_id = ${run.id}::uuid
       AND r.status = 'FAILED'
       AND NOT EXISTS (
         SELECT 1 FROM integration_sync_records x
          WHERE x.business_id = r.business_id AND x.connection_id = r.connection_id
            AND x.retry_of_id = r.id)
       AND NOT EXISTS (
         SELECT 1 FROM integration_sync_records s
          WHERE s.business_id = r.business_id AND s.connection_id = r.connection_id
            AND s.status = 'SUCCEEDED' AND s.entity = r.entity
            AND s.external_id = r.external_id AND s.created_at > r.created_at)
       AND NOT EXISTS (
         SELECT 1 FROM integration_sync_records s
          WHERE s.business_id = r.business_id AND s.connection_id = r.connection_id
            AND s.status = 'SUCCEEDED' AND s.entity = r.entity
            AND s.local_id = r.local_id AND s.created_at > r.created_at)
     ORDER BY r.id`;
}

/**
 * What a retry did with each record it was given, and with no other: a result for a record it was
 * not given is ignored, and a record with no result still counts as failed.
 */
export function matchRetry(
  records: readonly AdapterRetryRecord[],
  results: readonly AdapterRetryResult[],
): RecordRow[] {
  const byId = new Map(results.map((r) => [r.recordId, r]));
  return records.map((record) => {
    const result = byId.get(record.id);
    return {
      externalId: usableExternalId(result?.externalId) ?? record.externalId,
      localId: usableLocalId(result?.localId) ?? record.localId,
      action: result?.action ?? record.action,
      ...(result && !result.errorCode ? {} : { errorCode: result?.errorCode ?? 'sync_failed' }),
      retryOfId: record.id,
    };
  });
}
