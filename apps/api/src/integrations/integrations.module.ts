import { Module } from '@nestjs/common';
import type { Database } from '@firmivra/db';
import { AuditService } from '../audit/audit.service.js';
import { poolSecrets } from '../auth/sealed.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';
import { NotificationsModule } from '../notifications/notifications.controller.js';
import { quickBooksPayrollAdapters } from '../payroll/quickbooks/quickbooks-payroll.setup.js';
import { CustomIntegrationService } from './custom-integration.service.js';
import { IntegrationsCallbackController } from './integrations-callback.controller.js';
import {
  IntegrationRequestsController,
  IntegrationsController,
} from './integrations.controller.js';
import { IntegrationsReadService } from './integrations-read.service.js';
import { IntegrationRequestNoticeJob } from './integration-request-notice.job.js';
import { IntegrationSyncJob } from './integration-sync.job.js';
import { IntegrationsService, IntegrationStateTokens } from './integrations.service.js';
import { AutomationIntegrationEventsService } from '../automations/integration-events.service.js';
import { INTEGRATION_ADAPTERS, type ProviderAdapter } from './provider-adapter.js';
import { ProviderRegistry } from './provider-registry.js';
import { OUTBOUND_HTTP, SafeOutboundHttp } from './safe-http.js';
import { createSecretStore, SECRET_STORE, type SecretStore } from './secret-store.js';

/**
 * The Integrations module (R55; contract in packages/types/src/integrations): the main page, the
 * marketplace, connect and reconnect (a provider's own authorization, or write-only credentials),
 * the Manage page, mappings, the connection test, sync runs, disconnect, requests for an
 * integration not listed, and Custom API & Webhooks. Provider logic lives in adapters registered
 * under INTEGRATION_ADAPTERS; a provider with none (QuickBooks Payroll too, until its app is
 * configured) answers 409 COMING_SOON.
 * Exports ProviderRegistry and IntegrationsReadService for the modules that read provider
 * readiness (Communications senders, Automations checks), and IntegrationsService for Payroll's
 * Sync Completed Payroll (Payroll Review 3 Flow-N7). The notice job tells a requester when Super
 * Admin marks their request Available or Declined (Integrations Review 3, R07).
 */
@Module({
  imports: [NotificationsModule],
  controllers: [
    IntegrationsController,
    IntegrationRequestsController,
    IntegrationsCallbackController,
  ],
  providers: [
    ProviderRegistry,
    IntegrationsReadService,
    IntegrationsService,
    CustomIntegrationService,
    // Payroll Review 3 Flow-N7: connections on automatic sync are synced when their time comes.
    IntegrationSyncJob,
    // Integrations Review 3 (R07, O13): the requester's one notice for Available or Declined.
    IntegrationRequestNoticeJob,
    // Automations Review 3 R03: keeps the client events an adapter's sync reports (it needs only
    // the database, so it is provided here too and the two modules never import each other).
    AutomationIntegrationEventsService,
    // Provider adapters: each only once Firmivra's own app at the provider is configured. Tests
    // supply fakes.
    {
      provide: INTEGRATION_ADAPTERS,
      inject: [ENV, DATABASE, AuditService, SECRET_STORE],
      useFactory: (
        env: Env,
        database: Database,
        audit: AuditService,
        secrets: SecretStore,
      ): ProviderAdapter[] =>
        quickBooksPayrollAdapters(env, new SafeOutboundHttp(), database, audit, secrets),
    },
    { provide: SECRET_STORE, useFactory: () => createSecretStore() },
    { provide: OUTBOUND_HTTP, useFactory: () => new SafeOutboundHttp() },
    {
      provide: IntegrationStateTokens,
      inject: [ENV],
      useFactory: (env: Env) => new IntegrationStateTokens(poolSecrets(env)),
    },
  ],
  exports: [ProviderRegistry, IntegrationsReadService, IntegrationsService, SECRET_STORE],
})
export class IntegrationsModule {}
