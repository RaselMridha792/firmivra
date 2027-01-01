import { randomUUID } from 'node:crypto';
import { type DynamicModule, Module } from '@nestjs/common';

import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AuditModule } from './audit/audit.service.js';
import { DeniedAccessModule } from './audit/denied-access.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AuthModule } from './auth/auth.module.js';
import { RolesGuard } from './auth/roles.guard.js';
import { SignInModule } from './auth/sign-in.controller.js';
import { PortalInfoModule } from './client-auth/portal-info.controller.js';
import { PortalAnnouncementsModule } from './client-portal/portal-announcements.js';
import { PortalAccessModule } from './client-portal/portal-access.js';
import { PortalLockModule } from './client-portal/portal-lock.js';
import { PortalManagementModule } from './client-portal/portal-management.js';
import { PortalContactModule } from './client-portal/portal-contact.js';
import { PortalTabsModule } from './client-portal/portal-tabs.js';
import { PaymentPreferencesModule } from './payments/preferences/payment-preferences.js';
import { ClientSignUpsModule } from './client-auth/client-sign-ups.controller.js';
import { PortalSignInModule } from './client-auth/portal-sign-in.controller.js';
import { SignUpModule } from './client-auth/sign-up.controller.js';
import { TenantGuard } from './auth/tenant.guard.js';
import { PlatformRollupsModule } from './platform-rollups/rollups.job.js';
import { BusinessModule } from './business/business.controller.js';
import { ConfigModule } from './config/config.module.js';
import type { Env } from './config/env.js';
import { DatabaseModule } from './database/database.module.js';
import { DevModule } from './dev/dev.controller.js';
import { HealthModule } from './health/health.controller.js';
import { SystemStatusModule } from './system-status/system-status.controller.js';
import { FirmApplicationsModule } from './firm-applications/firm-applications.controller.js';
import { AdminFirmProfileModule } from './admin-firm-profile/admin-firm-profile.controller.js';
import { AdminNotificationsModule } from './admin-notifications/admin-notifications.controller.js';
import { AdminCommunicationsModule } from './admin-communications/admin-communications.controller.js';
import { AdminIntegrationsModule } from './admin-integrations/admin-integrations.controller.js';
import { MeModule } from './me/me.controller.js';
import { NotificationsModule } from './notifications/notifications.controller.js';
import { StaffPhoneModule } from './staff-phone/staff-phone.controller.js';
import { NotifyModule } from './notify/notify.module.js';
import { TaxStatusesModule } from './tax-statuses/tax-statuses.controller.js';
import { ClientsModule } from './clients/clients.controller.js';
import { PortalInvitationsModule } from './client-invitations/portal-invitations.controller.js';
import { TaxReturnsModule } from './tax-returns/tax-returns.controller.js';
import { EngagementsModule } from './engagements/engagements.controller.js';
import { LeadsModule } from './leads/leads.controller.js';
import { TagsModule } from './tags/tags.controller.js';
import { IntakesModule } from './intake/intakes.controller.js';
import { MessagesModule } from './messages/messages.module.js';
import { SettingsModule } from './settings/settings.controller.js';
import { AgreementsModule } from './agreements/agreements.controller.js';
import { AppointmentsModule } from './appointments/appointments.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { BusinessEntitiesModule } from './business-entities/business-entities.module.js';
import { PayrollModule } from './payroll/payroll.module.js';
import { AuditViewerModule } from './audit-viewer/audit-log.controller.js';
import { CalculatorsModule } from './calculators/calculators.controller.js';
import { ContentModule } from './content/content.controller.js';
import { SupportAccessModule } from './support-access/support-access.controller.js';
import { AdminAuditModule } from './admin-audit/admin-audit.controller.js';
import { AdminSettingsModule } from './admin-settings/admin-settings.controller.js';
import { AdminReportsModule } from './admin-reports/admin-reports.controller.js';
import { AdminSupportModule } from './admin-support/admin-support.module.js';
import { FirmivraRequestsModule } from './firmivra-requests/firmivra-requests.controller.js';
import { AdminTeamModule } from './admin-team/admin-team.module.js';
import { AdminBillingModule } from './admin-billing/admin-billing.module.js';
import { AdminSubscriptionsModule } from './admin-subscriptions/admin-subscriptions.module.js';
import { AdminSalesModule } from './admin-sales/admin-sales.module.js';
import { CrmModule } from './crm/crm.module.js';
import { AdminWebsiteModule } from './admin-website/admin-website.module.js';
import { PublicPlansModule } from './public-plans/public-plans.module.js';
import { PublicDemoRequestsModule } from './public-demo-requests/public-demo-requests.module.js';
import { WebsiteInquiriesModule } from './website-inquiries/website-inquiries.module.js';
import { TeamModule } from './team/team.controller.js';
import { TasksModule } from './tasks/tasks.module.js';
import { AutomationsModule } from './automations/automations.module.js';
import { TaxPlanningModule } from './tax-planning/tax-planning.module.js';
import { AdvisoryModule } from './advisory/advisory.module.js';
import { DepartmentsModule } from './departments/departments.module.js';
import { LocationsModule } from './locations/locations.module.js';
import { RolesModule } from './roles/roles.module.js';
import { StaffModule } from './staff/staff.module.js';
import { CommunicationsModule } from './communications/communications.module.js';
import { WorkspacesModule } from './workspaces/workspaces.module.js';
import { DocumentsModule } from './storage/documents.controller.js';
import { ScanQueueModule } from './storage/scan-queue/scan-queue.module.js';
import { EmailEventsModule } from './notifications/email-events/email-events.module.js';
import { ScanRouterModule } from './storage/scan-queue/scan-router.js';
import { BeginOnlineModule } from './begin-online/begin-online.controller.js';
import { IntakeLinkModule } from './intake-link/intake-link.controller.js';
import { LeadSequencesModule } from './leads/lead-sequences.service.js';
import { LeadRoutingModule } from './leads/lead-routing.service.js';
import { DashboardModule } from './dashboard/dashboard.controller.js';
import { CheckoutModule } from './payments/checkout/checkout.controller.js';
import { PayLinkModule } from './payments/pay-link/pay-link.controller.js';
import { InvoicesModule } from './payments/invoices/invoices.module.js';
import { RefundsModule } from './payments/refunds/refunds.controller.js';
import { OfflinePaymentsModule } from './payments/offline/offline-payments.controller.js';
import { StripeWebhookModule } from './payments/webhooks/stripe-webhook.controller.js';
import { EsignModule } from './esign/esign.module.js';
import { PaymentsSetupModule } from './payments/setup/payments-setup.controller.js';
import { StripeClientModule } from './payments/stripe/stripe-client.module.js';
import { ComplianceModule } from './compliance/compliance.module.js';
import { AgreementWordsModule } from './templates/agreement-words.module.js';
import { TemplatesModule } from './templates/templates.module.js';
import { IntegrationsModule } from './integrations/integrations.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { BookkeepingModule } from './bookkeeping/bookkeeping.module.js';
import { FirmDataDownloadsModule } from './firm-data-downloads/firm-data-downloads.module.js';

/** Pretty one-line logs in local development, when pino-pretty is installed (not in the image). */
function prettyTransport(env: Env) {
  if (env.NODE_ENV !== 'development') return undefined;
  try {
    import.meta.resolve('pino-pretty');
    return { target: 'pino-pretty', options: { singleLine: true } };
  } catch {
    return undefined;
  }
}

@Module({})
export class AppModule {
  static forRoot(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(env),
        LoggerModule.forRoot({
          pinoHttp: {
            level: env.LOG_LEVEL,
            genReqId: (req) => (req as { id?: string }).id ?? randomUUID(),
            // Never log credentials, codes or cookies.
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers["x-download-link"]',
                'req.headers.cookie',
                'req.headers["x-origin-verify"]',
                'res.headers["set-cookie"]',
              ],
              remove: true,
            },
            transport: prettyTransport(env),
          },
        }),
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),
        DatabaseModule,
        AuthModule,
        AuditModule,
        // Audit Log Review 2, M02b: refused security-sensitive requests are audited.
        DeniedAccessModule,
        NotifyModule,
        NotificationsModule,
        StaffPhoneModule,
        HealthModule,
        SystemStatusModule,
        MeModule,
        FirmApplicationsModule,
        FirmDataDownloadsModule,
        AdminFirmProfileModule,
        AdminNotificationsModule,
        AdminCommunicationsModule,
        AdminIntegrationsModule,
        TaxStatusesModule,
        ClientsModule,
        PortalInvitationsModule,
        TaxReturnsModule,
        EngagementsModule,
        LeadsModule,
        TagsModule,
        IntakesModule,
        MessagesModule,
        SettingsModule,
        AgreementsModule,
        TeamModule,
        CalculatorsModule,
        ContentModule,
        AppointmentsModule,
        CatalogModule,
        BusinessEntitiesModule,
        PayrollModule,
        AuditViewerModule,
        SupportAccessModule,
        AdminAuditModule,
        AdminSettingsModule,
        AdminReportsModule,
        AdminSupportModule,
        FirmivraRequestsModule,
        AdminTeamModule,
        AdminBillingModule,
        AdminSubscriptionsModule,
        AdminSalesModule,
        CrmModule,
        AdminWebsiteModule,
        PublicPlansModule,
        PublicDemoRequestsModule,
        WebsiteInquiriesModule,
        WorkspacesModule,
        TasksModule,
        DashboardModule,
        DocumentsModule,
        ScanRouterModule,
        ScanQueueModule,
        EmailEventsModule,
        InvoicesModule,
        CheckoutModule,
        PayLinkModule,
        StripeWebhookModule,
        RefundsModule,
        EsignModule,
        OfflinePaymentsModule,
        StripeClientModule,
        PaymentsSetupModule,
        SignInModule,
        PortalInfoModule,
        PortalAnnouncementsModule,
        PortalAccessModule,
        PortalLockModule,
        PortalManagementModule,
        PortalTabsModule,
        PortalContactModule,
        PaymentPreferencesModule,
        SignUpModule,
        PortalSignInModule,
        ClientSignUpsModule,
        BusinessModule,
        BeginOnlineModule,
        IntakeLinkModule,
        LeadSequencesModule,
        LeadRoutingModule,
        AutomationsModule,
        ComplianceModule,
        TemplatesModule,
        AgreementWordsModule,
        IntegrationsModule,
        TaxPlanningModule,
        AdvisoryModule,
        DepartmentsModule,
        LocationsModule,
        RolesModule,
        StaffModule,
        CommunicationsModule,
        ReportsModule,
        ...(env.AUTH_MODE === 'local' ? [DevModule] : []),
        BookkeepingModule,
        // The platform's daily rollups (reports and integration usage).
        PlatformRollupsModule,
      ],
      // Run in this order on every request. Each skips @Public() routes.
      providers: [
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: TenantGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    };
  }
}
