import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type {
  IntegrationConnectionDetail,
  IntegrationConnectionSummary,
  IntegrationEnvironment,
  IntegrationMappings,
  IntegrationProvider,
  IntegrationRequestRow,
  IntegrationSyncPreview,
  IntegrationSyncRun,
  IntegrationTestResult,
} from '@firmivra/types';
import { z } from 'zod';
import { PermissionGrantsService } from '../roles/permission-grants.service.js';
import { AuditService } from '../audit/audit.service.js';
import { AutomationIntegrationEventsService } from '../automations/integration-events.service.js';
import { type PoolSecrets, Sealer } from '../auth/sealed.js';
import type { TenantContext } from '../common/request-context.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';
import { isUniqueViolation, memberNames, notFound } from '../workspaces/common.js';
import {
  type ConnectionRow,
  entityLabelOf,
  integrationErrors,
  reasonInfo,
  requireManageAs,
  toRun,
  toSummary,
} from './integrations.common.js';
import type {
  ConnectBody,
  CreateRequestBody,
  MappingsBody,
  ReconnectBody,
  SettingsBody,
  SyncBody,
} from './integrations-input.js';
import { IntegrationsReadService } from './integrations-read.service.js';
import {
  AdapterError,
  type AdapterCheck,
  type AdapterClientEvent,
  type AdapterConnection,
  type AdapterGrant,
  type AdapterPreview,
  type AdapterRetryRecord,
  type ProviderAdapter,
} from './provider-adapter.js';
import { ProviderRegistry } from './provider-registry.js';
import { SECRET_STORE, type SecretStore, secretRefOf } from './secret-store.js';
import { matchRetry, type RecordRow, recordsToRetry, saveRecords } from './sync-records.js';
import { auditChanges } from '../audit/audit-changes.js';

type Connect = z.output<typeof ConnectBody>;
type Reconnect = z.output<typeof ReconnectBody>;
type Settings = z.output<typeof SettingsBody>;
type Sync = z.output<typeof SyncBody>;
type Mappings = z.output<typeof MappingsBody>;
type NewRequest = z.output<typeof CreateRequestBody>;

/** The state of an authorization in progress: sealed, bound to the user and the browser that began it. */
const StateClaim = z.object({
  pool: z.literal('STAFF'),
  businessId: z.uuid(),
  userId: z.uuid(),
  provider: z.string(),
  environment: z.enum(['LIVE', 'TEST']),
  /** The firm's chosen settings, kept until the callback so a failed authorization loses nothing. */
  settings: z.record(z.string(), z.unknown()),
  testAfterConnect: z.boolean(),
  /** Reconnecting this connection (null: a new one). */
  connectionId: z.uuid().nullable(),
  /** Also in a cookie the connect response set: the callback needs both to match. */
  nonce: z.string(),
});
export type StateClaim = z.infer<typeof StateClaim>;
export const INTEGRATION_STATE_LABEL = 'fv-integration-oauth-v1';
export const INTEGRATION_STATE_SECONDS = 600;
export const STATE_COOKIE = 'fv_int_state';

export class IntegrationStateTokens extends Sealer<StateClaim> {
  constructor(secrets: PoolSecrets) {
    super(INTEGRATION_STATE_LABEL, StateClaim as never, secrets);
  }
}

/** A connect answer, with the cookie nonce the controller sets (and strips from the body). */
export type ConnectOutcome =
  | { mode: 'REDIRECT'; url: string; nonce: string }
  | { mode: 'CONNECTED'; connection: IntegrationConnectionSummary };

const ENTITY = 'integration_connection';
/** A provider's refusals the firm fixes by reconnecting (the connection then needs attention). */
const ATTENTION_CODES: readonly AdapterError['code'][] = [
  'authorization_expired',
  'authorization_revoked',
  'permission_missing',
];
/** Automations Review 3 R03: the most client events one sync may record (the rest are dropped). */
const MAX_CLIENT_EVENTS_PER_SYNC = 2_000;

/** R11: a finished run is saved with a row per record, so a large sync needs longer than usual. */
const SAVE_RUN_LIMITS = { timeout: 60_000 };

/** A queued sync run; with `retry` (R11), it sends only these failed records of an earlier run. */
export interface QueuedRun {
  id: string;
  entity: string;
  retry?: AdapterRetryRecord[];
}

/**
 * A run set with no progress for this long was lost with the API task that ran it (a restart or a
 * deploy): nothing will finish it.
 */
const LOST_AFTER_MS = 60 * 60_000;
const LOST_MESSAGE = 'The sync was interrupted before it finished';

/** The next scheduled sync: AUTO with a frequency only (Payroll's auto-sync uses it too). */
export const nextSyncOf = (mode: 'AUTO' | 'MANUAL', minutes: number | null, from = new Date()) =>
  mode === 'AUTO' && minutes ? new Date(from.getTime() + minutes * 60_000) : null;

/** The permission keys of a provider, for the enabled objects: what the screen asks the provider for. */
const scopesFor = (provider: IntegrationProvider, entities: string[]) =>
  provider.permissions
    .filter((p) => p.entity === null || entities.includes(p.entity))
    .map((p) => p.key);

/**
 * Writes of the Integrations module: connect and reconnect (the provider's own authorization, or
 * write-only credentials), settings, sync now, pause, resume, test, disconnect, mappings and
 * requests. Provider logic is in the adapters; this service is the lifecycle. No secret is ever
 * returned or logged: a grant goes to the secret store and only `secret_ref` is kept. Everything is
 * the firm's own, audited with ids, provider codes and field names.
 */
@Injectable()
export class IntegrationsService {
  private readonly logger = new Logger(IntegrationsService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(ENV) private readonly env: Env,
    @Inject(SECRET_STORE) private readonly secrets: SecretStore,
    private readonly registry: ProviderRegistry,
    private readonly reader: IntegrationsReadService,
    private readonly audit: AuditService,
    private readonly states: IntegrationStateTokens,
    @Optional() private readonly grants?: PermissionGrantsService,
    @Optional() private readonly automationEvents?: AutomationIntegrationEventsService,
  ) {}

  private inFirm<T>(
    businessId: string,
    fn: (tx: TxClient) => Promise<T>,
    limits?: { timeout: number },
  ): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn, limits);
  }

  private redirectUri() {
    return `${this.env.APP_BASE_URL.replace(/\/+$/, '')}/api/v1/integrations/callback`;
  }

  // ---------- Connect ----------

  async connect(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    key: string,
    body: Connect,
  ): Promise<ConnectOutcome> {
    await requireManageAs(this.grants, tenant, userId);
    const provider = this.registry.get(key);
    if (!provider) throw notFound();
    const adapter = this.registry.adapter(key);
    if (provider.comingSoon && !adapter) throw integrationErrors.comingSoon(provider.name);
    if (!provider.environments.includes(body.environment)) {
      throw integrationErrors.notSupported(
        `${provider.name} has no ${body.environment === 'TEST' ? 'test' : 'live'} mode`,
      );
    }
    const settings = this.checkSettings(provider, body.settings ?? {});
    const existing = await this.inFirm(businessId, (tx) =>
      tx.integrationConnection.findUnique({
        where: {
          businessId_provider_environment: {
            businessId,
            provider: key,
            environment: body.environment,
          },
        },
        select: { id: true, status: true },
      }),
    );
    if (existing && existing.status !== 'DISCONNECTED')
      throw integrationErrors.alreadyConnected(provider.name);
    return this.begin(businessId, userId, provider, adapter, {
      environment: body.environment,
      settings,
      credentials: body.credentials,
      testAfterConnect: body.testAfterConnect,
      connectionId: existing?.id ?? null,
    });
  }

  async reconnect(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Reconnect,
  ): Promise<ConnectOutcome> {
    await requireManageAs(this.grants, tenant, userId);
    const c = await this.inFirm(businessId, (tx) =>
      tx.integrationConnection.findFirst({ where: { businessId, id } }),
    );
    const provider = c ? this.registry.get(c.provider) : undefined;
    if (!c || !provider) throw notFound();
    const adapter = this.registry.adapter(c.provider);
    if (provider.comingSoon && !adapter) throw integrationErrors.comingSoon(provider.name);
    const settings = this.storedSettings(
      c.settings,
      c.entities,
      c.direction,
      c.syncMode,
      c.syncEveryMinutes,
    );
    return this.begin(businessId, userId, provider, adapter, {
      environment: c.environment,
      settings,
      credentials: body.credentials,
      testAfterConnect: true,
      connectionId: c.id,
    });
  }

  /** The settings a connection holds, in the shape connect takes (so a reconnect keeps them). */
  private storedSettings(
    raw: unknown,
    entities: string[],
    direction: string,
    syncMode: string,
    syncEveryMinutes: number | null,
  ): Record<string, unknown> {
    const options = (raw as { options?: unknown } | null)?.options;
    return { entities, direction, syncMode, syncEveryMinutes, ...(options ? { options } : {}) };
  }

  private async begin(
    businessId: string,
    userId: string,
    provider: IntegrationProvider,
    adapter: ProviderAdapter | undefined,
    input: {
      environment: IntegrationEnvironment;
      settings: Record<string, unknown>;
      credentials: Record<string, string> | undefined;
      testAfterConnect: boolean;
      connectionId: string | null;
    },
  ): Promise<ConnectOutcome> {
    const resolved = this.resolveSettings(provider, input.settings);
    if (provider.authMethod === 'NONE') {
      const connection = await this.save(
        businessId,
        userId,
        provider,
        input.environment,
        resolved,
        null,
        input.connectionId,
        input.testAfterConnect,
      );
      return { mode: 'CONNECTED', connection };
    }
    if (!adapter) throw integrationErrors.comingSoon(provider.name);
    if (provider.authMethod === 'API_KEY') {
      const credentials = input.credentials ?? {};
      const missing = provider.credentialFields.filter((f) => !credentials[f.key]);
      if (missing.length > 0 || !adapter.verifyCredentials) {
        throw integrationErrors.invalid(
          'credentials',
          missing.length
            ? `Enter ${missing.map((m) => m.label).join(', ')}`
            : 'This provider does not take credentials',
        );
      }
      const unknown = Object.keys(credentials).filter(
        (k) => !provider.credentialFields.some((f) => f.key === k),
      );
      if (unknown.length > 0)
        throw integrationErrors.invalid('credentials', 'Unknown credential field');
      const grant = await this.verify(adapter, credentials, input.environment);
      const connection = await this.save(
        businessId,
        userId,
        provider,
        input.environment,
        resolved,
        grant,
        input.connectionId,
        input.testAfterConnect,
      );
      return { mode: 'CONNECTED', connection };
    }
    // OAUTH2 and PROVIDER_LINK: the provider's own page; no password is ever collected here.
    if (!adapter.authorizeUrl) throw integrationErrors.comingSoon(provider.name);
    const nonce = randomBytes(24).toString('base64url');
    const state = await this.states.seal(
      {
        pool: 'STAFF',
        businessId,
        userId,
        provider: provider.provider,
        environment: input.environment,
        settings: input.settings,
        testAfterConnect: input.testAfterConnect,
        connectionId: input.connectionId,
        nonce,
      },
      INTEGRATION_STATE_SECONDS,
    );
    const url = adapter.authorizeUrl({
      redirectUri: this.redirectUri(),
      state,
      environment: input.environment,
      scopes: scopesFor(provider, resolved.entities),
    });
    return { mode: 'REDIRECT', url, nonce };
  }

  /** The provider refused or failed: a short, safe answer (credentials rejected, or unavailable). */
  private async verify(
    adapter: ProviderAdapter,
    credentials: Record<string, string>,
    environment: IntegrationEnvironment,
  ): Promise<AdapterGrant> {
    try {
      return await adapter.verifyCredentials!(credentials, environment);
    } catch (error) {
      if (error instanceof AdapterError && error.code === 'credentials_rejected') {
        throw integrationErrors.credentialsRejected();
      }
      this.logger.warn(`Provider ${adapter.provider}: credential check failed`);
      throw integrationErrors.providerUnavailable();
    }
  }

  /**
   * The callback's work: the state was opened and matched to the browser by the controller; the
   * code is exchanged for a grant and the connection saved. Returns the provider code for the
   * redirect back to the screen.
   */
  async complete(
    claim: StateClaim,
    code: string,
  ): Promise<{ provider: string; connectionId: string }> {
    const provider = this.registry.get(claim.provider);
    const adapter = this.registry.adapter(claim.provider);
    if (!provider || !adapter?.exchange) throw integrationErrors.authorizationFailed();
    let grant: AdapterGrant;
    try {
      grant = await adapter.exchange({
        code,
        redirectUri: this.redirectUri(),
        environment: claim.environment,
      });
    } catch {
      throw integrationErrors.authorizationFailed();
    }
    const settings = this.resolveSettings(provider, claim.settings);
    const connection = await this.save(
      claim.businessId,
      claim.userId,
      provider,
      claim.environment,
      settings,
      grant,
      claim.connectionId,
      claim.testAfterConnect,
    );
    return { provider: provider.provider, connectionId: connection.id };
  }

  /** Creates or updates (a reconnect, or a DISCONNECTED row coming back) the connection with its grant. */
  private async save(
    businessId: string,
    userId: string,
    provider: IntegrationProvider,
    environment: IntegrationEnvironment,
    s: ReturnType<IntegrationsService['resolveSettings']>,
    grant: AdapterGrant | null,
    connectionId: string | null,
    testAfterConnect: boolean,
  ): Promise<IntegrationConnectionSummary> {
    const id = connectionId ?? randomUUID();
    const ref = grant ? secretRefOf(businessId, id) : null;
    if (grant && ref) await this.secrets.put(ref, grant.secret);
    let row;
    try {
      row = await this.inFirm(businessId, async (tx) => {
        const data = {
          status: 'CONNECTED' as const,
          statusReason: null,
          accountLabel: grant?.accountLabel ?? null,
          accountIdLast4: grant?.accountId ? grant.accountId.slice(-4) : null,
          ...(ref ? { secretRef: ref, secretRotatedAt: new Date() } : {}),
          settings: {
            options: s.options,
            ...(grant?.grantedPermissions ? { granted: grant.grantedPermissions } : {}),
          } as Prisma.InputJsonObject,
          entities: s.entities,
          direction: s.direction,
          syncMode: s.syncMode,
          syncEveryMinutes: s.syncEveryMinutes,
          connectedAt: new Date(),
          connectedByUserId: userId,
          disconnectedAt: null,
          // Integrations Review 3 (R05): connecting never queues a sync. The schedule starts after
          // the first sync, which staff run on purpose from its review (Run First Sync).
          nextSyncAt: null,
        };
        const saved = connectionId
          ? await tx.integrationConnection.update({ where: { id }, data })
          : await tx.integrationConnection.create({
              data: { id, businessId, provider: provider.provider, environment, ...data },
            });
        // Payroll Review 3 (F01/B03): the payroll clients that chose this provider before the firm
        // connected it now use the connection.
        if (provider.category === 'PAYROLL_HR')
          await tx.payrollClient.updateMany({
            where: { businessId, providerKey: provider.provider, connectionId: null },
            data: { connectionId: id },
          });
        await this.audit.logIn(
          tx,
          connectionId ? 'integration.reconnected' : 'integration.connected',
          { type: ENTITY, id },
          { provider: provider.provider, environment },
          { businessId, actorUserId: userId },
        );
        return saved;
      });
    } catch (error) {
      if (ref) await this.secrets.remove(ref).catch(() => undefined);
      if (isUniqueViolation(error)) throw integrationErrors.alreadyConnected(provider.name);
      throw error;
    }
    if (testAfterConnect) {
      await this.runTest(businessId, userId, id).catch(() => undefined);
    }
    return (
      toSummary(
        (await this.inFirm(businessId, (tx) =>
          tx.integrationConnection.findFirstOrThrow({ where: { businessId, id } }),
        )) as ConnectionRow,
      ) ?? toSummary(row as ConnectionRow)
    );
  }

  // ---------- Settings ----------

  /**
   * The firm's choices checked against the provider's catalog: objects it has, a direction it and
   * every enabled object support, a frequency it offers (AUTO only), options it defines with values
   * of the right kind. Anything else is 409 INVALID_CONFIGURATION or NOT_SUPPORTED.
   */
  checkSettings(
    provider: IntegrationProvider,
    input: Record<string, unknown>,
  ): Record<string, unknown> {
    const entities = input.entities as string[] | undefined;
    if (entities) {
      const unknown = entities.filter((e) => !provider.entities.some((x) => x.key === e));
      if (unknown.length > 0)
        throw integrationErrors.invalidConfiguration(
          `${provider.name} has no “${unknown[0]}” data`,
        );
    }
    const direction = input.direction as IntegrationSyncRunDirection | undefined;
    const enabled = provider.entities.filter((e) =>
      (entities ?? provider.entities.filter((x) => x.defaultEnabled).map((x) => x.key)).includes(
        e.key,
      ),
    );
    if (direction) {
      if (!provider.directions.includes(direction)) {
        throw integrationErrors.notSupported(
          `${provider.name} does not support ${direction === 'TWO_WAY' ? 'two-way' : direction.toLowerCase()} sync`,
        );
      }
      const bad = enabled.find((e) => !e.directions.includes(direction));
      if (bad)
        throw integrationErrors.notSupported(
          `${bad.label} does not support ${direction === 'TWO_WAY' ? 'two-way' : direction.toLowerCase()} sync`,
        );
    }
    const minutes = input.syncEveryMinutes as number | null | undefined;
    if (minutes != null && !provider.frequencies.includes(minutes)) {
      throw integrationErrors.notSupported(
        `${provider.name} syncs every ${provider.frequencies.join(', ')} minutes`,
      );
    }
    if (minutes != null && input.syncMode === 'MANUAL') {
      throw integrationErrors.invalidConfiguration('A manual sync has no frequency');
    }
    const options = input.options as Record<string, unknown> | undefined;
    if (options) {
      for (const [k, v] of Object.entries(options)) {
        const def = provider.options.find((o) => o.key === k);
        if (!def) throw integrationErrors.invalidConfiguration(`Unknown option “${k}”`);
        const kindOk =
          def.type === 'TOGGLE'
            ? typeof v === 'boolean'
            : def.type === 'MULTI_SELECT'
              ? Array.isArray(v)
              : typeof v === 'string';
        if (!kindOk)
          throw integrationErrors.invalidConfiguration(
            `“${def.label}” has the wrong kind of value`,
          );
        if (def.choices.length > 0) {
          const values = Array.isArray(v) ? (v as string[]) : typeof v === 'string' ? [v] : [];
          if (values.some((x) => !def.choices.some((c) => c.value === x))) {
            throw integrationErrors.invalidConfiguration(
              `“${def.label}” has a choice that is not offered`,
            );
          }
        }
      }
    }
    return input;
  }

  /** Defaults filled in for a connect: the provider's default objects, direction, frequency and options. */
  resolveSettings(provider: IntegrationProvider, input: Record<string, unknown>) {
    const entities =
      (input.entities as string[] | undefined) ??
      provider.entities.filter((e) => e.defaultEnabled).map((e) => e.key);
    // Payroll Review 3 Flow-N7: a payroll provider starts on manual sync ("Auto-sync Completed
    // Payrolls" off) until the firm switches it on; every other provider syncs on a schedule.
    const syncMode =
      (input.syncMode as 'AUTO' | 'MANUAL' | undefined) ??
      (provider.category === 'PAYROLL_HR' ? 'MANUAL' : 'AUTO');
    const direction =
      (input.direction as IntegrationSyncRunDirection | undefined) ??
      (provider.directions.includes('TWO_WAY') ? 'TWO_WAY' : provider.directions[0]!);
    const minutes =
      syncMode === 'MANUAL'
        ? null
        : ((input.syncEveryMinutes as number | null | undefined) ??
          provider.frequencies[Math.min(2, provider.frequencies.length - 1)] ??
          null);
    const options: Record<string, unknown> = {};
    for (const o of provider.options) {
      if (o.defaultValue !== null && !o.afterConnect) options[o.key] = o.defaultValue;
    }
    Object.assign(options, input.options ?? {});
    return { entities, syncMode, direction, syncEveryMinutes: minutes, options };
  }

  async updateSettings(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Settings,
  ): Promise<IntegrationConnectionDetail> {
    await requireManageAs(this.grants, tenant, userId);
    await this.inFirm(businessId, async (tx) => {
      const c = await tx.integrationConnection.findFirst({ where: { businessId, id } });
      const provider = c ? this.registry.get(c.provider) : undefined;
      if (!c || !provider) throw notFound();
      if (c.status === 'DISCONNECTED') throw integrationErrors.notConnected();
      const merged = {
        entities: body.entities ?? c.entities,
        direction: body.direction ?? c.direction,
        syncMode: body.syncMode ?? c.syncMode,
        syncEveryMinutes:
          body.syncEveryMinutes === undefined ? c.syncEveryMinutes : body.syncEveryMinutes,
        options: {
          ...((c.settings as { options?: Record<string, unknown> } | null)?.options ?? {}),
          ...(body.options ?? {}),
        },
      };
      if (body.syncMode === 'MANUAL' && body.syncEveryMinutes != null) {
        throw integrationErrors.invalidConfiguration('A manual sync has no frequency');
      }
      if (merged.syncMode === 'MANUAL') merged.syncEveryMinutes = null;
      else if (merged.syncEveryMinutes === null)
        merged.syncEveryMinutes =
          provider.frequencies[Math.min(2, provider.frequencies.length - 1)] ?? null;
      this.checkSettings(provider, merged);
      const previous = (c.settings ?? {}) as Record<string, unknown>;
      await tx.integrationConnection.update({
        where: { id },
        data: {
          entities: merged.entities,
          direction: merged.direction,
          syncMode: merged.syncMode,
          syncEveryMinutes: merged.syncEveryMinutes,
          settings: { ...previous, options: merged.options } as Prisma.InputJsonObject,
          // R05: saving settings never queues a first sync; a schedule runs only once one has.
          nextSyncAt:
            c.status === 'PAUSED' || !(await this.firstSyncRan(tx, c))
              ? null
              : nextSyncOf(merged.syncMode, merged.syncEveryMinutes),
        },
      });
      await this.audit.logIn(
        tx,
        'integration.settings_changed',
        { type: ENTITY, id },
        // Audit Log Review 2, R03: each changed setting's old and new value.
        {
          provider: c.provider,
          ...auditChanges({ ...c, options: previous['options'] }, merged, {
            fields: Object.keys(body),
          }),
        },
        { businessId, actorUserId: userId },
      );
    });
    return this.reader.connection(businessId, tenant, id, userId);
  }

  // ---------- Sync, pause, resume ----------

  async syncNow(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Sync,
  ): Promise<IntegrationSyncRun> {
    await requireManageAs(this.grants, tenant, userId);
    const { run, provider, entities } = await this.inFirm(businessId, async (tx) => {
      const c = await tx.integrationConnection.findFirst({ where: { businessId, id } });
      const provider = c ? this.registry.get(c.provider) : undefined;
      if (!c || !provider) throw notFound();
      const created = await this.queueRuns(tx, businessId, id, {
        entities: body.entities,
        requestedByUserId: userId,
        manual: true,
      });
      const first = await tx.integrationSyncRun.findFirstOrThrow({ where: { id: created[0]!.id } });
      return { run: first, provider, entities: created };
    });
    this.executeInBackground(businessId, id, entities);
    const names = await this.inFirm(businessId, (tx) => memberNames(tx, businessId, [userId]));
    return toRun(run, provider, names);
  }

  /**
   * Integrations Review 3 (R11): sends the failed records of a finished run again, in a new run.
   * Only those: a record that went through, in that run, in an earlier retry or in a later sync, is
   * never sent again. The connection row is the lock and a connection syncs one run set at a time,
   * so two clicks start one retry. A run from before the last reconnect is not retried: the
   * connection may be to another company now, and its ids would name that company's records.
   */
  async retryFailed(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    runId: string,
  ): Promise<IntegrationSyncRun> {
    await requireManageAs(this.grants, tenant, userId);
    const { run, provider, retry, names } = await this.inFirm(businessId, async (tx) => {
      const source = await tx.integrationSyncRun.findFirst({
        where: { businessId, connectionId: id, id: runId },
      });
      if (!source) throw notFound();
      const c = await this.lockIdle(
        tx,
        businessId,
        id,
        'retry',
        'cannot retry failed records on their own yet',
      );
      if (c.connectedAt > source.createdAt)
        throw integrationErrors.nothingToRetry(
          'This integration was reconnected after that run. Run Sync Now instead.',
        );
      if (c.entities.length > 0 && !c.entities.includes(source.entity))
        throw integrationErrors.invalidConfiguration(
          `“${source.entity}” is not switched on for this connection`,
        );
      const retry = await recordsToRetry(tx, source);
      if (retry.length === 0)
        throw integrationErrors.nothingToRetry('No failed record of this run is left to retry');
      const run = await tx.integrationSyncRun.create({
        data: {
          businessId,
          connectionId: id,
          entity: source.entity,
          manual: true,
          requestedByUserId: userId,
        },
      });
      await this.audit.logIn(
        tx,
        'integration.sync_retried',
        { type: ENTITY, id },
        {
          provider: c.provider,
          entity: source.entity,
          runId,
          retryRunId: run.id,
          records: retry.length,
        },
        { businessId, actorUserId: userId },
      );
      // Read here, not after the commit: once the retry has started, the answer must say so.
      const names = await memberNames(tx, businessId, [userId]);
      return { run, provider: this.registry.get(c.provider), retry, names };
    });
    this.executeInBackground(businessId, id, [{ id: run.id, entity: run.entity, retry }]);
    return toRun(run, provider, names);
  }

  /**
   * Integrations Review 3 (R10, P07, I-UA06): the first sync's preview. The provider's adapter
   * counts, for each object switched on, what a sync would add, update and skip and the possible
   * duplicates. Nothing is written (no run, no status, no schedule, no check time), no job starts
   * and nobody is notified; only the audit trail records who looked. Manage only. A provider whose
   * connector cannot preview answers NOT_SUPPORTED; one asking to reconnect, NOT_CONNECTED; one
   * that cannot be reached, PROVIDER_UNAVAILABLE.
   */
  async preview(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<IntegrationSyncPreview> {
    await requireManageAs(this.grants, tenant, userId);
    const c = await this.inFirm(businessId, (tx) =>
      tx.integrationConnection.findFirst({ where: { businessId, id } }),
    );
    const provider = c ? this.registry.get(c.provider) : undefined;
    if (!c || !provider) throw notFound();
    if (c.status === 'DISCONNECTED' || c.status === 'NEEDS_ATTENTION')
      throw integrationErrors.notConnected();
    const adapter = this.registry.adapter(c.provider);
    if (!adapter?.preview)
      throw integrationErrors.notSupported(`${provider.name} cannot preview a sync yet`);
    if (c.entities.length === 0)
      throw integrationErrors.invalidConfiguration('Switch on at least one data type to sync');
    const secret = c.secretRef ? await this.secrets.get(c.secretRef) : null;
    const connection = this.adapterConnection(c);
    const items: IntegrationSyncPreview['items'] = [];
    for (const entity of c.entities) {
      let counts: AdapterPreview;
      try {
        counts = await adapter.preview({ secret, connection, entity });
      } catch (error) {
        if (error instanceof AdapterError && ATTENTION_CODES.includes(error.code))
          throw integrationErrors.notConnected();
        if (error instanceof AdapterError && error.code === 'company_not_matched') {
          const { message, nextStep } = reasonInfo(error.code)!;
          throw integrationErrors.invalidConfiguration(`${message}. ${nextStep}`);
        }
        this.logger.warn(`Provider ${c.provider}: preview failed`);
        throw integrationErrors.providerUnavailable();
      }
      items.push({
        entity,
        entityLabel: entityLabelOf(provider, entity),
        adds: counts.adds,
        updates: counts.updates,
        skips: counts.skips,
        duplicates: counts.duplicates,
      });
    }
    const sum = (key: keyof AdapterPreview) => items.reduce((n, item) => n + item[key], 0);
    await this.audit.log(
      'integration.sync_previewed',
      { type: ENTITY, id },
      { provider: c.provider, entities: c.entities },
      { businessId, actorUserId: userId },
    );
    return {
      environment: c.environment,
      direction: c.direction,
      items,
      totals: {
        adds: sum('adds'),
        updates: sum('updates'),
        skips: sum('skips'),
        duplicates: sum('duplicates'),
      },
      previewedAt: new Date().toISOString(),
    };
  }

  /**
   * Closes, as failed, the runs a restart or a deploy left QUEUED or RUNNING, so their connection
   * can sync again. Its next sync time stays as it was. In the caller's transaction, for one
   * connection or all of the firm's.
   */
  async closeLostRuns(tx: TxClient, businessId: string, connectionId?: string): Promise<void> {
    const open = await tx.integrationSyncRun.findMany({
      where: {
        businessId,
        ...(connectionId ? { connectionId } : {}),
        status: { in: ['QUEUED', 'RUNNING'] },
      },
      select: { id: true, connectionId: true, startedAt: true, createdAt: true },
    });
    const now = new Date();
    for (const id of new Set(open.map((r) => r.connectionId))) {
      const runs = open.filter((r) => r.connectionId === id);
      const last = Math.max(...runs.map((r) => (r.startedAt ?? r.createdAt).getTime()));
      if (now.getTime() - last < LOST_AFTER_MS) continue;
      await tx.$queryRaw`SELECT id FROM integration_connections WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      const { count } = await tx.integrationSyncRun.updateMany({
        where: {
          businessId,
          id: { in: runs.map((r) => r.id) },
          status: { in: ['QUEUED', 'RUNNING'] },
        },
        data: {
          status: 'FAILED',
          errorCode: 'sync_failed',
          errorMessage: LOST_MESSAGE,
          finishedAt: now,
        },
      });
      await tx.integrationConnection.updateMany({
        where: { businessId, id, status: 'SYNCING' },
        data: { status: 'CONNECTED' },
      });
      this.logger.warn(`Connection ${id}: ${count} sync run(s) never finished; closed as failed`);
    }
  }

  /**
   * R05: whether the first sync has run, which starts the schedule. One that left some records out
   * counts, though `lastSyncAt` names only a sync with none failed (I-UA04).
   */
  async firstSyncRan(
    tx: TxClient,
    c: { id: string; businessId: string; lastSyncAt: Date | null; connectedAt: Date },
  ): Promise<boolean> {
    if (c.lastSyncAt && c.lastSyncAt >= c.connectedAt) return true;
    const partial = await tx.integrationSyncRun.count({
      where: {
        businessId: c.businessId,
        connectionId: c.id,
        status: 'PARTIAL',
        createdAt: { gte: c.connectedAt },
      },
    });
    return partial > 0;
  }

  /**
   * Locks a connection for a new run set and checks it can start one: connected, its provider's
   * adapter can do it, and nothing QUEUED or RUNNING.
   */
  private async lockIdle(
    tx: TxClient,
    businessId: string,
    id: string,
    can: 'sync' | 'retry',
    cannot: string,
  ) {
    await tx.$queryRaw`SELECT id FROM integration_connections WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const c = await tx.integrationConnection.findFirst({ where: { businessId, id } });
    if (!c) throw notFound();
    const name = this.registry.get(c.provider)?.name ?? c.provider;
    if (c.status === 'DISCONNECTED' || c.status === 'NEEDS_ATTENTION')
      throw integrationErrors.notConnected();
    if (!this.registry.adapter(c.provider)?.[can])
      throw integrationErrors.notSupported(`${name} ${cannot}`);
    await this.closeLostRuns(tx, businessId, id);
    const busy = await tx.integrationSyncRun.count({
      where: { businessId, connectionId: id, status: { in: ['QUEUED', 'RUNNING'] } },
    });
    if (busy > 0) throw integrationErrors.syncInProgress();
    return c;
  }

  /**
   * Queues one sync run per object of a connection, in the caller's transaction, for Sync Now,
   * Payroll's Sync Completed Payroll and the automatic sync job (Payroll Review 3 Flow-N7). The
   * connection row is the lock: two requests at once queue one run set; a connection with a run
   * QUEUED or RUNNING refuses (SYNC_IN_PROGRESS), and one whose provider has no adapter that syncs
   * refuses (NOT_SUPPORTED), so nothing ever reads as synced that was not. `anyEntity` lets a
   * caller that names its own object (Payroll's "payroll") sync it on a connection whose object
   * list was never set. The caller runs `execute` (or `executeInBackground`) after committing.
   */
  async queueRuns(
    tx: TxClient,
    businessId: string,
    id: string,
    input: {
      entities?: string[];
      requestedByUserId: string | null;
      manual: boolean;
      anyEntity?: boolean;
    },
  ): Promise<{ id: string; entity: string }[]> {
    const c = await this.lockIdle(tx, businessId, id, 'sync', 'has nothing to sync');
    const entities = input.entities ?? c.entities;
    const unknown =
      input.anyEntity && c.entities.length === 0
        ? []
        : entities.filter((e) => !c.entities.includes(e));
    if (unknown.length > 0)
      throw integrationErrors.invalidConfiguration(
        `“${unknown[0]}” is not switched on for this connection`,
      );
    if (entities.length === 0)
      throw integrationErrors.invalidConfiguration('Switch on at least one data type to sync');
    const created: { id: string; entity: string }[] = [];
    for (const entity of entities) {
      const r = await tx.integrationSyncRun.create({
        data: {
          businessId,
          connectionId: id,
          entity,
          manual: input.manual,
          requestedByUserId: input.requestedByUserId,
        },
        select: { id: true, entity: true },
      });
      created.push(r);
    }
    await this.audit.logIn(
      tx,
      input.manual ? 'integration.sync_requested' : 'integration.sync_scheduled',
      { type: ENTITY, id },
      { provider: c.provider, entities },
      { businessId, ...(input.requestedByUserId ? { actorUserId: input.requestedByUserId } : {}) },
    );
    return created;
  }

  /** `execute` without waiting for it: the browser need not stay open. Never rejects. */
  executeInBackground(businessId: string, id: string, runs: QueuedRun[]) {
    void this.execute(businessId, id, runs).catch((error: unknown) => {
      this.logger.error(`Sync of ${id} failed to run: ${(error as Error).name}`);
    });
  }

  /**
   * One run through the adapter: its counts and, when the adapter names its records (R11; a retry
   * always does), a row for each.
   */
  private async runThrough(
    adapter: ProviderAdapter,
    input: { secret: string | null; connection: AdapterConnection; entity: string },
    retry: AdapterRetryRecord[] | undefined,
  ): Promise<{
    records: number;
    failed: number;
    rows: RecordRow[];
    events: AdapterClientEvent[];
  }> {
    const counted = (rows: RecordRow[], events: AdapterClientEvent[] = []) => ({
      records: rows.length,
      failed: rows.filter((r) => r.errorCode).length,
      rows,
      events,
    });
    if (retry) {
      const out = await adapter.retry!({ ...input, records: retry });
      return counted(matchRetry(retry, out.results), out.events);
    }
    const out = await adapter.sync!(input);
    return out.results
      ? counted(out.results, out.events)
      : { records: out.records, failed: out.failed, rows: [], events: out.events ?? [] };
  }

  /** Whether the connection is still the one a sync began with: not disconnected or renewed since. */
  private async sameConnection(businessId: string, c: { id: string; connectedAt: Date }) {
    const now = await this.inFirm(businessId, (tx) =>
      tx.integrationConnection.findFirst({
        where: { businessId, id: c.id },
        select: { status: true, connectedAt: true },
      }),
    );
    return now?.status !== 'DISCONNECTED' && now?.connectedAt.getTime() === c.connectedAt.getTime();
  }

  private async closeDisconnected(businessId: string, runs: QueuedRun[]): Promise<void> {
    await this.inFirm(businessId, (tx) =>
      tx.integrationSyncRun.updateMany({
        where: { businessId, id: { in: runs.map((r) => r.id) } },
        data: {
          status: 'FAILED',
          errorCode: 'disconnected',
          errorMessage: 'The integration was disconnected before this ran',
          finishedAt: new Date(),
        },
      }),
    );
  }

  /** Runs the queued entities one after another through the adapter; counts and errors go on the runs. */
  async execute(businessId: string, id: string, runs: QueuedRun[]): Promise<void> {
    const c = await this.inFirm(businessId, (tx) =>
      tx.integrationConnection.findFirst({ where: { businessId, id } }),
    );
    if (!c) return;
    // Disconnected between the click and now: nothing is sent, and the runs say so.
    if (c.status === 'DISCONNECTED') return this.closeDisconnected(businessId, runs);
    const adapter = this.registry.adapter(c.provider);
    const connection = this.adapterConnection(c);
    await this.inFirm(businessId, (tx) =>
      tx.integrationConnection.updateMany({
        where: { id, businessId, status: { not: 'DISCONNECTED' } },
        data: { status: c.status === 'PAUSED' ? 'PAUSED' : 'SYNCING' },
      }),
    );
    let failedWith: AdapterError | null = null;
    let anyFailed = false;
    const clientEvents: AdapterClientEvent[] = [];
    for (const [i, r] of runs.entries()) {
      // Disconnected (and perhaps connected again, to another company) since the last object:
      // nothing more is sent with the access this sync began with.
      if (i > 0 && !(await this.sameConnection(businessId, c))) {
        await this.closeDisconnected(businessId, runs.slice(i));
        break;
      }
      await this.inFirm(businessId, (tx) =>
        tx.integrationSyncRun.update({
          where: { id: r.id },
          data: { status: 'RUNNING', startedAt: new Date() },
        }),
      );
      try {
        // Read here, so a secret store that does not answer fails the run instead of leaving it open.
        const secret = c.secretRef ? await this.secrets.get(c.secretRef) : null;
        const out = await this.runThrough(
          adapter!,
          { secret, connection, entity: r.entity },
          r.retry,
        );
        const leftOut = await this.inFirm(
          businessId,
          async (tx) => {
            const unnamed = await saveRecords(
              tx,
              { id: r.id, businessId, connectionId: id, entity: r.entity },
              out.rows,
            );
            await tx.integrationSyncRun.update({
              where: { id: r.id },
              data: {
                status: out.failed > 0 ? 'PARTIAL' : 'SUCCEEDED',
                recordCount: out.records,
                failedCount: out.failed,
                finishedAt: new Date(),
              },
            });
            return unnamed;
          },
          SAVE_RUN_LIMITS,
        );
        if (leftOut > 0)
          this.logger.warn(`Sync run ${r.id}: ${leftOut} record result(s) without a usable id`);
        if (out.failed > 0) anyFailed = true;
        clientEvents.push(...out.events);
      } catch (error) {
        const code = error instanceof AdapterError ? error.code : 'sync_failed';
        if (error instanceof AdapterError) failedWith = error;
        anyFailed = true;
        await this.inFirm(businessId, (tx) =>
          tx.integrationSyncRun.update({
            where: { id: r.id },
            data: {
              status: 'FAILED',
              errorCode: code,
              errorMessage: reasonInfo(code)?.message ?? 'The sync failed',
              finishedAt: new Date(),
            },
          }),
        );
      }
    }
    await this.inFirm(businessId, async (tx) => {
      // Payroll Review 3 Flow-N7: pause and the schedule may have changed while the sync ran, so the
      // next sync follows the connection as it is now, not as it was at the start.
      await tx.$queryRaw`SELECT id FROM integration_connections WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      const saved = (await tx.integrationConnection.findFirst({ where: { businessId, id } })) ?? c;
      // Disconnected while the sync ran: it stays disconnected, with nothing scheduled.
      if (saved.status === 'DISCONNECTED') return;
      // Connected again since: this result is the earlier connection's, not the new one's.
      if (saved.connectedAt.getTime() !== c.connectedAt.getTime()) return;
      const now = new Date();
      const attention = failedWith && ATTENTION_CODES.includes(failedWith.code);
      await tx.integrationConnection.update({
        where: { id },
        data: attention
          ? {
              status: 'NEEDS_ATTENTION',
              statusReason: failedWith!.code,
              // I-UA04: a sync that failed is an attempt, not the last sync (its run keeps the time).
              nextSyncAt: null,
            }
          : {
              status: saved.status === 'PAUSED' ? 'PAUSED' : 'CONNECTED',
              statusReason: null,
              // R11: a retry is a few records, not a sync of the object: the last sync and the
              // schedule stay as they are.
              ...(runs.some((r) => r.retry)
                ? {}
                : {
                    lastSyncAt: anyFailed ? c.lastSyncAt : now,
                    nextSyncAt:
                      saved.status === 'PAUSED'
                        ? null
                        : nextSyncOf(saved.syncMode, saved.syncEveryMinutes, now),
                  }),
            },
      });
    });
    await this.recordClientEvents(businessId, id, c.provider, clientEvents);
  }

  /**
   * Automations Review 3 R03: the client events a sync found become "Provider event received"
   * occurrences. Only a type the adapter lists is kept, for a live client of this firm, once per
   * provider id (a repeat is not a second event). One event that can't be kept never stops the
   * others or the sync; it is logged by connection id only.
   */
  private async recordClientEvents(
    businessId: string,
    connectionId: string,
    provider: string,
    events: AdapterClientEvent[],
  ): Promise<void> {
    if (!this.automationEvents) return;
    let dropped = 0;
    for (const e of events.slice(0, MAX_CLIENT_EVENTS_PER_SYNC)) {
      if (!this.registry.reportsEvent(provider, e.type)) {
        dropped += 1;
        continue;
      }
      try {
        await this.automationEvents.record({
          businessId,
          connectionId,
          clientId: e.clientId,
          eventType: e.type,
          providerEventId: e.providerEventId,
          occurredAt: e.occurredAt,
        });
      } catch {
        dropped += 1;
      }
    }
    dropped += Math.max(0, events.length - MAX_CLIENT_EVENTS_PER_SYNC);
    if (dropped > 0)
      this.logger.warn(`Connection ${connectionId}: ${dropped} client event(s) not recorded`);
  }

  private adapterConnection(c: {
    id: string;
    businessId: string;
    provider: string;
    environment: IntegrationEnvironment;
    settings: unknown;
    entities: string[];
  }): AdapterConnection {
    return {
      id: c.id,
      businessId: c.businessId,
      provider: c.provider,
      environment: c.environment,
      settings: ((c.settings as { options?: Record<string, unknown> } | null)?.options ??
        {}) as Record<string, unknown>,
      entities: c.entities,
    };
  }

  pause(businessId: string, tenant: TenantContext, userId: string, id: string) {
    return this.setPaused(businessId, tenant, userId, id, true);
  }
  resume(businessId: string, tenant: TenantContext, userId: string, id: string) {
    return this.setPaused(businessId, tenant, userId, id, false);
  }

  private async setPaused(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    pause: boolean,
  ): Promise<IntegrationConnectionSummary> {
    await requireManageAs(this.grants, tenant, userId);
    const row = await this.inFirm(businessId, async (tx) => {
      const c = await tx.integrationConnection.findFirst({ where: { businessId, id } });
      if (!c) throw notFound();
      if (c.status === 'DISCONNECTED' || c.status === 'NEEDS_ATTENTION')
        throw integrationErrors.notConnected();
      if (pause && c.status === 'PAUSED') throw integrationErrors.alreadyPaused(true);
      if (!pause && c.status !== 'PAUSED') throw integrationErrors.alreadyPaused(false);
      const saved = await tx.integrationConnection.update({
        where: { id },
        data: pause
          ? { status: 'PAUSED', nextSyncAt: null }
          : {
              status: 'CONNECTED',
              // R05: resuming one that never synced queues nothing; Run First Sync starts it.
              nextSyncAt: (await this.firstSyncRan(tx, c))
                ? nextSyncOf(c.syncMode, c.syncEveryMinutes)
                : null,
            },
      });
      await this.audit.logIn(
        tx,
        pause ? 'integration.paused' : 'integration.resumed',
        { type: ENTITY, id },
        { provider: c.provider },
        { businessId, actorUserId: userId },
      );
      return saved;
    });
    return toSummary(row as ConnectionRow);
  }

  // ---------- Test ----------

  async test(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<IntegrationTestResult> {
    await requireManageAs(this.grants, tenant, userId);
    return this.runTest(businessId, userId, id);
  }

  async runTest(
    businessId: string,
    userId: string | null,
    id: string,
  ): Promise<IntegrationTestResult> {
    const c = await this.inFirm(businessId, (tx) =>
      tx.integrationConnection.findFirst({ where: { businessId, id } }),
    );
    if (!c) throw notFound();
    if (c.status === 'DISCONNECTED') throw integrationErrors.notConnected();
    const adapter = this.registry.adapter(c.provider);
    const secret = c.secretRef ? await this.secrets.get(c.secretRef) : null;
    let checks: AdapterCheck[];
    try {
      checks = adapter
        ? await adapter.test(secret, this.adapterConnection(c))
        : [
            { key: 'AUTHENTICATION', ok: true },
            { key: 'API', ok: true },
            { key: 'DATA_SYNC', ok: true },
            { key: 'RECENT_ERRORS', ok: true },
            { key: 'PERMISSIONS', ok: true },
          ];
    } catch {
      checks = [{ key: 'API', ok: false, message: 'The provider could not be reached' }];
    }
    const ok = checks.every((x) => x.ok);
    const failedAuth = checks.find((x) => x.key === 'AUTHENTICATION' && !x.ok);
    const failedPerm = checks.find((x) => x.key === 'PERMISSIONS' && !x.ok);
    const failedApi = checks.find((x) => x.key === 'API' && !x.ok);
    const reason = failedAuth
      ? 'authorization_expired'
      : failedPerm
        ? 'permission_missing'
        : failedApi
          ? 'provider_outage'
          : null;
    const runId = await this.inFirm(businessId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM integration_connections WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      const saved = await tx.integrationConnection.findFirstOrThrow({ where: { businessId, id } });
      // Disconnected while the provider was asked: there is no connection left to report on.
      if (saved.status === 'DISCONNECTED') throw integrationErrors.notConnected();
      const now = new Date();
      const run = await tx.integrationSyncRun.create({
        data: {
          businessId,
          connectionId: id,
          entity: 'test',
          manual: true,
          requestedByUserId: userId,
          status: ok ? 'SUCCEEDED' : 'FAILED',
          errorCode: ok ? null : (reason ?? 'sync_failed'),
          errorMessage: ok ? null : 'The connection test found a problem',
          startedAt: now,
          finishedAt: now,
        },
        select: { id: true },
      });
      await tx.integrationConnection.update({
        where: { id },
        data: {
          lastCheckAt: now,
          ...(!ok && reason && saved.status !== 'PAUSED'
            ? { status: 'NEEDS_ATTENTION', statusReason: reason }
            : {}),
          ...(ok && saved.status === 'NEEDS_ATTENTION'
            ? {
                status: 'CONNECTED',
                statusReason: null,
                // The failed sync cleared the schedule; it goes on, as after a pause.
                nextSyncAt:
                  saved.nextSyncAt ??
                  ((await this.firstSyncRan(tx, saved))
                    ? nextSyncOf(saved.syncMode, saved.syncEveryMinutes)
                    : null),
              }
            : {}),
        },
      });
      await this.audit.logIn(
        tx,
        'integration.tested',
        { type: ENTITY, id },
        { provider: c.provider, ok },
        { businessId, ...(userId ? { actorUserId: userId } : {}) },
      );
      return run.id;
    });
    const health = await this.reader.health(businessId, id);
    const labels = new Map(health.checks.map((h) => [h.key, h]));
    return {
      ok,
      summary: ok
        ? 'Connection is active and working properly.'
        : (checks.find((x) => !x.ok)?.message ?? 'This connection needs attention.'),
      checks: checks.map((x) => ({
        key: x.key,
        label: labels.get(x.key)?.label ?? x.key,
        ok: x.ok,
        message: x.ok ? null : (x.message ?? labels.get(x.key)?.message ?? null),
      })),
      suggestions: health.suggestions,
      checkedAt: new Date().toISOString(),
      runId,
    };
  }

  // ---------- Disconnect ----------

  async disconnect(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
  ): Promise<IntegrationConnectionSummary> {
    await requireManageAs(this.grants, tenant, userId);
    const c = await this.inFirm(businessId, (tx) =>
      tx.integrationConnection.findFirst({ where: { businessId, id } }),
    );
    if (!c) throw notFound();
    if (c.status === 'DISCONNECTED') return toSummary(c as ConnectionRow);
    const adapter = this.registry.adapter(c.provider);
    if (c.secretRef) {
      const secret = await this.secrets.get(c.secretRef).catch(() => null);
      // Best effort at the provider; the secret is removed either way.
      await adapter?.revoke?.(secret, this.adapterConnection(c)).catch(() => {
        this.logger.warn(`Provider ${c.provider}: revoke failed`);
      });
      await this.secrets.remove(c.secretRef);
    }
    const saved = await this.inFirm(businessId, async (tx) => {
      const row = await tx.integrationConnection.update({
        where: { id },
        data: {
          status: 'DISCONNECTED',
          statusReason: null,
          disconnectedAt: new Date(),
          secretRef: null,
          nextSyncAt: null,
        },
      });
      await this.audit.logIn(
        tx,
        'integration.disconnected',
        { type: ENTITY, id },
        { provider: c.provider },
        { businessId, actorUserId: userId },
      );
      return row;
    });
    return toSummary(saved as ConnectionRow);
  }

  // ---------- Mappings ----------

  async saveMappings(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Mappings,
  ): Promise<IntegrationMappings> {
    await requireManageAs(this.grants, tenant, userId);
    return this.inFirm(businessId, async (tx) => {
      const c = await tx.integrationConnection.findFirst({ where: { businessId, id } });
      const provider = c ? this.registry.get(c.provider) : undefined;
      if (!c || !provider) throw notFound();
      if (c.status === 'DISCONNECTED') throw integrationErrors.notConnected();
      const scope = provider.mappingScopes.find((s) => s.scope === body.scope);
      if (!scope)
        throw integrationErrors.invalidConfiguration(
          `${provider.name} has no “${body.scope}” fields to map`,
        );
      for (const [i, p] of body.pairs.entries()) {
        if (
          !scope.localFields.some((f) => f.key === p.localField) ||
          !scope.externalFields.some((f) => f.key === p.externalField)
        ) {
          throw integrationErrors.invalidConfiguration(
            `Pair ${i + 1} names a field that is not in the list`,
          );
        }
        if (!provider.directions.includes(p.direction)) {
          throw integrationErrors.notSupported(
            `${provider.name} does not support ${p.direction.toLowerCase()} mapping`,
          );
        }
      }
      await tx.integrationFieldMapping.deleteMany({
        where: { businessId, connectionId: id, scope: body.scope },
      });
      if (body.pairs.length > 0) {
        await tx.integrationFieldMapping.createMany({
          data: body.pairs.map((p, i) => ({
            businessId,
            connectionId: id,
            scope: body.scope,
            localField: p.localField,
            externalField: p.externalField,
            direction: p.direction,
            sortOrder: i,
          })),
        });
      }
      await this.audit.logIn(
        tx,
        'integration.mappings_changed',
        { type: ENTITY, id },
        { provider: c.provider, scope: body.scope, pairs: body.pairs.length },
        { businessId, actorUserId: userId },
      );
      return this.reader.mappingsIn(tx, businessId, id);
    });
  }

  // ---------- Requests ----------

  async createRequest(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    body: NewRequest,
  ): Promise<IntegrationRequestRow> {
    await requireManageAs(this.grants, tenant, userId);
    const row = await this.inFirm(businessId, async (tx) => {
      const created = await tx.integrationRequest.create({
        data: {
          businessId,
          requestedByUserId: userId,
          providerName: body.providerName,
          websiteUrl: body.websiteUrl ?? null,
          category: body.category ?? null,
          connectTo: body.connectTo,
          businessReason: body.businessReason ?? null,
        },
      });
      await this.audit.logIn(
        tx,
        'integration_request.created',
        { type: 'integration_request', id: created.id },
        { category: body.category ?? null },
        { businessId, actorUserId: userId },
      );
      const names = await memberNames(tx, businessId, [userId]);
      return { created, names };
    });
    return this.reader.requestRow(row.created, row.names);
  }
}

type IntegrationSyncRunDirection = 'IMPORT' | 'EXPORT' | 'TWO_WAY';
