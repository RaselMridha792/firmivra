import type { IntegrationEnvironment } from '@firmivra/types';
import type { ProviderPayroll } from '../payroll/provider-import/provider-payroll.js';

// The provider-adapter seam: provider logic (the sign-in, the sync, the test, the revoke) lives in
// one adapter per provider, never scattered through the module. An adapter is registered under the
// INTEGRATION_ADAPTERS token; a provider with no adapter is "coming soon". The Integrations API
// never sees a secret except to hand it to the adapter that needs it.

export interface AdapterConnection {
  id: string;
  businessId: string;
  provider: string;
  environment: IntegrationEnvironment;
  /** Non-secret options the firm chose. */
  settings: Record<string, unknown>;
  entities: string[];
}

/** What an adapter returns after a successful authorization or credential check. */
export interface AdapterGrant {
  /** The tokens or key, as one string (JSON when the adapter has several). Saved in the secret store. */
  secret: string;
  accountLabel?: string;
  /** The provider's account id; only its last 4 characters are kept. */
  accountId?: string;
  /** Permission keys the provider granted (of the catalog's list). */
  grantedPermissions?: string[];
}

export interface AdapterCheck {
  key: 'AUTHENTICATION' | 'API' | 'DATA_SYNC' | 'RECENT_ERRORS' | 'PERMISSIONS';
  ok: boolean;
  message?: string;
}

/**
 * Integrations Review 3 (R10): what one object's sync would do, counted before it runs: records
 * it would add, update and skip, and the possible duplicates (a record that matches more than one
 * on the other side).
 */
export interface AdapterPreview {
  adds: number;
  updates: number;
  skips: number;
  duplicates: number;
}

/** Why one record failed; the message staff read is ours, never the provider's text. */
export type AdapterRecordErrorCode =
  | 'record_invalid'
  | 'record_missing'
  | 'record_conflict'
  | 'permission_missing'
  | 'rate_limited'
  | 'provider_outage'
  | 'sync_failed';

/** Integrations Review 3 (R11): what a sync did with one record. Ids only, never its content. */
export interface AdapterRecordResult {
  /** The provider's id of the record (at most 255 characters, no spaces), when it has one. */
  externalId?: string | null;
  /** Firmivra's id of the record, when it has one. At least one of the two is needed. */
  localId?: string | null;
  action: 'ADD' | 'UPDATE' | 'SKIP';
  /** Set exactly when the record failed. */
  errorCode?: AdapterRecordErrorCode;
}

/** R11: a failed record to send again. */
export interface AdapterRetryRecord {
  /** Names the record in the retry's results. */
  id: string;
  externalId: string | null;
  localId: string | null;
  action: AdapterRecordResult['action'];
}
export type AdapterRetryResult = AdapterRecordResult & {
  /** The `id` of the record it was given. */
  recordId: string;
};

/** A failure an adapter reports; `code` is a short lower-case code that never carries data. */
export class AdapterError extends Error {
  constructor(
    readonly code:
      | 'authorization_expired'
      | 'authorization_revoked'
      | 'permission_missing'
      | 'provider_outage'
      | 'rate_limited'
      | 'credentials_rejected'
      /** Which of the firm's clients the provider's company belongs to is not clear. */
      | 'company_not_matched'
      | 'sync_failed',
    message = code,
  ) {
    super(message);
  }
}

/**
 * Automations Review 3 R03: one kind of client event a provider reports ("invoice.paid"), with the
 * plain words the rule builder shows for it. An adapter's list is fixed in its code, never read
 * from what a provider happens to send.
 */
export interface AdapterEventType {
  /** A short lower-case code: letters, digits, dots, dashes and underscores. */
  type: string;
  label: string;
}

/**
 * Automations Review 3 R03: one occurrence a sync found, already checked by the adapter and
 * matched to one of the firm's clients. Only these four values are kept (the provider's own id is
 * stored as a hash); the provider's payload never leaves the adapter.
 */
export interface AdapterClientEvent {
  /** One of the adapter's `automationEvents`; any other type is dropped. */
  type: string;
  clientId: string;
  /** The provider's own id of the occurrence: the same id twice is one event. */
  providerEventId: string;
  occurredAt: Date;
}

export interface ProviderAdapter {
  readonly provider: string;
  /**
   * Automations Review 3 R03: the client events this adapter reports from its sync. Automations
   * offers "Provider event received" only while a registered adapter lists some.
   */
  readonly automationEvents?: readonly AdapterEventType[];
  /** OAUTH2 and PROVIDER_LINK: the provider's authorization address for the browser. */
  authorizeUrl?(input: {
    redirectUri: string;
    state: string;
    environment: IntegrationEnvironment;
    scopes: string[];
  }): string;
  /** OAUTH2 and PROVIDER_LINK: the code from the callback, exchanged for a grant. */
  exchange?(input: {
    code: string;
    redirectUri: string;
    environment: IntegrationEnvironment;
  }): Promise<AdapterGrant>;
  /** API_KEY: the credentials the firm typed, checked with the provider. Throws AdapterError('credentials_rejected'). */
  verifyCredentials?(
    credentials: Record<string, string>,
    environment: IntegrationEnvironment,
  ): Promise<AdapterGrant>;
  /** The connection test: the health checks. */
  test(secret: string | null, connection: AdapterConnection): Promise<AdapterCheck[]>;
  /**
   * One object's sync; the counts are written to the run. Idempotent: duplicates are the adapter's
   * to avoid. With `results`, one per record it handled (R11), the counts are theirs and the failed
   * ones can be retried on their own.
   */
  sync?(input: { secret: string | null; connection: AdapterConnection; entity: string }): Promise<{
    records: number;
    failed: number;
    events?: AdapterClientEvent[];
    results?: AdapterRecordResult[];
  }>;
  /**
   * Integrations Review 3 (R11): sends exactly these failed records of an earlier sync again, and
   * answers with one result for each. It throws only when it sent none of them: once some went
   * through, it answers, with an error code on the others.
   */
  retry?(input: {
    secret: string | null;
    connection: AdapterConnection;
    entity: string;
    records: AdapterRetryRecord[];
  }): Promise<{ results: AdapterRetryResult[]; events?: AdapterClientEvent[] }>;
  /**
   * Integrations Review 3 (R10): one object's first-sync preview. Reads the provider and the
   * records the sync would meet and counts what it would do; it never writes, on either side.
   */
  preview?(input: {
    secret: string | null;
    connection: AdapterConnection;
    entity: string;
  }): Promise<AdapterPreview>;
  /**
   * Payroll Review 3 (F01/B03): a connection is one company at the provider, so one payroll client
   * of the firm uses it and Payroll links the two before the first sync.
   */
  readonly onePayrollClient?: boolean;
  /**
   * Payroll Review 3 (F09/B02/B03): the provider's completed payrolls paid in a period (both days
   * included), for the comparison with Firmivra's. Reads only.
   */
  completedPayrolls?(input: {
    secret: string | null;
    connection: AdapterConnection;
    payFrom: string;
    payTo: string;
  }): Promise<ProviderPayroll>;
  /** Revokes the provider's access on disconnect (best effort). */
  revoke?(secret: string | null, connection: AdapterConnection): Promise<void>;
}

/** Nest token for the registered adapters (an array). */
export const INTEGRATION_ADAPTERS = Symbol('INTEGRATION_ADAPTERS');
