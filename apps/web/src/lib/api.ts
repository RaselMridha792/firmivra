import {
  createAdminSupportAccessClient,
  createAdminSupportClient,
  createAdminBillingClient,
  createAdminCrmClient,
  createAdminWebsiteClient,
  createPublicPlansClient,
  createPublicDemoRequestsClient,
  createPublicInquiriesClient,
  createAdminWebsiteInquiriesClient,
  createAdminSalesClient,
  createAdminSubscriptionsClient,
  createAdminTeamClient,
  createAgreementsClient,
  createApiClient,
  createAppointmentsClient,
  createAppointmentTypesClient,
  createAdminAuditClient,
  createAdminReportsClient,
  createAdminSettingsClient,
  createSettingPoliciesClient,
  createAuditLogClient,
  createAvailabilityClient,
  createBrandingClient,
  createBeginOnlineClient,
  createCalculatorsClient,
  createClientNotesClient,
  createClientsClient,
  createTagsClient,
  createClientSignUpsClient,
  createContentClient,
  createDocumentLibraryClient,
  createDocumentsClient,
  createEngagementsClient,
  createEsignClient,
  createFirmApplicationsClient,
  createAdminIntegrationsClient,
  createAdminFirmProfileClient,
  createAdminNotificationsClient,
  createAdminCommunicationsClient,
  createAdminBroadcastsClient,
  createIntakeFormsClient,
  createIntakesClient,
  createInvoicesClient,
  createLeadPipelineClient,
  createLeadSequencesClient,
  createLeadsClient,
  createDashboardClient,
  createDepartmentsClient,
  createMessagesClient,
  createMyAppointmentsClient,
  createMyWaitlistClient,
  createAppointmentWaitlistClient,
  createPublicBookingClient,
  createMyCalculatorsClient,
  createPublicCalculatorsClient,
  createMyContentClient,
  createMyDocumentsClient,
  createMyTasksClient,
  createPackageCheckoutClient,
  createPackageTestCheckoutClient,
  createPublicPackagesClient,
  createMyIntakesClient,
  createIntakeLinkClient,
  createPayLinkClient,
  createLeadRoutingClient,
  createLeadTransferClient,
  createMyIntakeAgreementsClient,
  createMyInvoicesClient,
  createMyMessagesClient,
  createMyNotesClient,
  createMyPayrollConfirmationsClient,
  createMyFiscalYearClient,
  createMySchedulesClient,
  createMyAnnouncementsClient,
  createMyNotificationsClient,
  createMyProfileClient,
  createMyReportsClient,
  createMyServicesClient,
  createMySignaturesClient,
  createMyAdvisoryClient,
  createMyTaxPlansClient,
  createSigningClient,
  createMyTaxReturnsClient,
  createNotificationsClient,
  createStaffPhoneClient,
  createPaymentsSetupClient,
  createFirmBillingClient,
  createPortalAnnouncementSettingsClient,
  createPortalContactClient,
  createPortalTabsClient,
  createPaymentPreferencesClient,
  createProfileChangesClient,
  createSupportMessagesClient,
  createFirmivraRequestsClient,
  createPublicAgreementsClient,
  createBinaryDownload,
  createDownload,
  createRequest,
  createRolesClient,
  createSchedulingClient,
  createAppointmentResourcesClient,
  createServicesPricingClient,
  createBusinessEntitiesClient,
  createSettingsClient,
  createSettingsOverviewClient,
  createLocationsClient,
  createStaffClient,
  createStaffMyProfileClient,
  createMySecurityClient,
  createMfaPolicyClient,
  createSupportAccessClient,
  createTasksClient,
  createBookkeepingClient,
  createBookkeepingTermsClient,
  createMyBookkeepingTermsClient,
  createPayrollClient,
  createTaskWorkClient,
  createComplianceClient,
  createTemplatesClient,
  createTemplateLinksClient,
  createAnnouncementUnsubscribeClient,
  createMyAnnouncementPreferencesClient,
  createAutomationsClient,
  createReportsClient,
  createAdvisoryClient,
  createIntegrationsClient,
  createTaxPlanningClient,
  createProjectDeadlinesClient,
  createCommunicationsClient,
  createTaxReturnsClient,
  createTaxReturnWorkspaceClient,
  createTaxStatusesClient,
  createTeamClient,
  createPortalInvitationClient,
  createPortalInvitationsClient,
  createClientPortalClient,
  createUsersClient,
  createWorkspacesClient,
} from '@firmivra/types';
import {
  createAppointmentsMock,
  createAppointmentTypesMock,
  createAvailabilityMock,
  myAppointmentsMock,
  publicBookingMock,
} from '../mocks/appointments';
import {
  createAgreementsMock,
  myIntakeAgreementsMock,
  publicAgreementsMock,
} from '../mocks/agreements';
import { createAppointmentWaitlistMock, myWaitlistMock } from '../mocks/appointment-waitlist';
import { createAuditLogMock } from '../mocks/audit-log';
import { createLocationsMock } from '../mocks/locations';
import { createAdminIntegrationsMock } from '../mocks/admin-integrations-api';
import { createAdminFirmProfileMock } from '../mocks/admin-firm-profile-api';
import { createAdminNotificationsMock } from '../mocks/admin-notifications-api';
import { createAdminCommunicationsMock } from '../mocks/admin-communications-api';
import { createAdminBroadcastsMock } from '../mocks/admin-broadcasts-api';
import { beginOnlineMock } from '../mocks/begin-online';
import { createAdminSupportAccessMock, createSupportAccessMock } from '../mocks/support-access';
import { createAdminCrmMock } from '../mocks/admin-crm';
import { createCalculatorsMock, myCalculatorsMock } from '../mocks/calculators';
import { createClientSignUpsMock } from '../mocks/client-auth';
import { createClientsMock } from '../mocks/clients';
import { createTagsMock } from '../mocks/tags';
import { createContentMock, myContentMock } from '../mocks/content';
import { createDocumentLibraryMock } from '../mocks/document-library';
import {
  addMockGeneratedDocument,
  createDocumentsMock,
  myDocumentsMock,
  shareMockGeneratedDocument,
} from '../mocks/documents';
import {
  createEsignMock,
  createSigningMock,
  MOCK_ESIGN_ROLE,
  mySignaturesMock,
} from '../mocks/esign';
import { myTaxPlansMock } from '../mocks/my-tax-plans';
import { myAdvisoryMock } from '../mocks/my-advisory';
import { createFirmApplicationsMock } from '../mocks/firm-applications';
import { myIntakesMock } from '../mocks/intake';
import { intakeLinkMock } from '../mocks/intake-link';
import { payLinkMock } from '../mocks/pay-link';
import { createLeadSequencesMock } from '../mocks/lead-sequences';
import { leadRoutingMock } from '../mocks/lead-routing';
import { createLeadTransferMock } from '../mocks/lead-transfer';
import { createInvoicesMock, myInvoicesMock } from '../mocks/invoices';
import { createLeadsMock } from '../mocks/leads';
import { createLeadPipelineMock } from '../mocks/leads-pipeline';
import { createIntakeFormsMock, createIntakesMock } from '../mocks/intake-forms';
import { createServicesPricingMock } from '../mocks/services-pricing';
import { createPackageTestCheckoutMock } from '../mocks/package-test-checkout';
import { createBusinessEntitiesMock } from '../mocks/business-entities';
import { createDashboardMock } from '../mocks/dashboard';
import { createEngagementsMock, myServicesMock } from '../mocks/engagements';
import { createMeMock } from '../mocks/me';
import { myProfileMock } from '../mocks/clients';
import {
  createClientNotesMock,
  createMessagesMock,
  myMessagesMock,
  myNotesMock,
} from '../mocks/messages';
import { createNotificationsMock, myNotificationsMock } from '../mocks/notifications';
import { myPayrollConfirmationsMock } from '../mocks/payroll-confirmations';
import { myFiscalYearMock } from '../mocks/my-fiscal-year';
import { mySchedulesMock } from '../mocks/my-schedules';
import { createStaffPhoneMock } from '../mocks/staff-phone';
import { createStaffProfileMock } from '../mocks/staff-profile';
import { createPaymentsSetupMock, MOCK_PAYMENTS_STAGE } from '../mocks/payments-setup';
import { createFirmBillingMock } from '../mocks/firm-billing';
import { createPaymentPreferencesMock } from '../mocks/payment-preferences';
import { createProfileChangesMock } from '../mocks/profile-changes';
import { createSupportMessagesMock } from '../mocks/support-messages';
import { createFirmivraRequestsMock } from '../mocks/firmivra-requests';
import { myAnnouncementsMock } from '../mocks/my-announcements';
import { createPortalAnnouncementSettingsMock } from '../mocks/portal-announcement-settings';
import { createPortalContactMock } from '../mocks/portal-contact';
import { createPortalTabsMock } from '../mocks/portal-tabs';
import { createSettingsMock } from '../mocks/settings';
import {
  createBrandingMock,
  createSettingsOverviewMock,
  createUsersMock,
} from '../mocks/settings-admin';
import { createSchedulingMock } from '../mocks/appointments-scheduling';
import { createAppointmentResourcesMock } from '../mocks/appointment-resources';
import { createDepartmentsMock, createRolesMock, createStaffMock } from '../mocks/staff-management';
import { createMySecurityMock } from '../mocks/my-security';
import { createMfaPolicyMock } from '../mocks/mfa-policy';
import { createTasksMock } from '../mocks/tasks';
import { createBookkeepingMock } from '../mocks/bookkeeping';
import { createAutomationsMock } from '../mocks/automations';
import { createComplianceMock } from '../mocks/compliance';
import { createPayrollMock } from '../mocks/payroll';
import { createReportsMock } from '../mocks/reports';
import { createTaskWorkMock } from '../mocks/tasks-work';
import { createTaxReturnWorkspaceMock } from '../mocks/tax-return-workspace';
import { createTaxPlanningMock } from '../mocks/tax-planning';
import { createProjectDeadlinesMock } from '../mocks/project-deadlines';
import { createAdvisoryMock } from '../mocks/business-advisory';
import { createCommunicationsMock } from '../mocks/communications';
import { createTemplatesMock, createTemplateLinksMock } from '../mocks/templates';
import { createMyTaxReturnsMock, createTaxReturnsMock } from '../mocks/tax-returns';
import { createTaxStatusesMock } from '../mocks/tax-statuses';
import { sharedTeamMock } from '../mocks/team';
import { createBookkeepingTermsMock } from '../mocks/bookkeeping-terms';
import { myBookkeepingTermsMock } from '../mocks/my-bookkeeping-terms';
import { createPortalInvitationsMock, portalInvitationMock } from '../mocks/portal-invitations';
import {
  announcementUnsubscribeMock,
  myAnnouncementPreferencesMock,
} from '../mocks/announcement-unsubscribe';
import { createClientPortalMock } from '../mocks/client-portal';
import { createAdminWebsiteMock } from '../mocks/admin-website';
import { createPublicPlansMock } from '../mocks/public-plans';
import { createPublicDemoRequestsMock } from '../mocks/public-demo-requests';
import {
  createAdminWebsiteInquiriesMock,
  createPublicInquiriesMock,
} from '../mocks/website-inquiries';
import { createWorkspacesMock, myReportsMock } from '../mocks/workspaces';
import { MOCK_ROLE, failable, mocked, mockedEmpty } from './mock';
import { announcingFetch, announcingTasksMock } from './data-changes';
import { sessionFetch } from './session';

/**
 * Same origin (/api/v1 on the current host). sessionFetch refreshes the session once on a 401
 * and opens the sign-in page if that fails (lib/session.ts). Each successful write names its area
 * to the browser's other tabs (lib/data-changes.ts, Dashboard Review 3 R03).
 */
const options = { baseUrl: '/api/v1', fetch: announcingFetch(sessionFetch) };
const request = createRequest(options);
/** Exports (CSV) through the same session refresh, so an expired access cookie never shows raw JSON. */
const download = createDownload(options);
/** Files read as bytes (a plan's PDF), through the same session refresh. */
const binary = createBinaryDownload(options);
/** False in production builds, where the compiler then drops every mock from the bundle. */
const dev = process.env.NODE_ENV !== 'production';

/**
 * Browser API client. The API's HttpOnly session cookie for this host is sent automatically and
 * never touched by JavaScript. Screens call `api.<module>.<fn>()` through useApiQuery and
 * useApiMutation, never fetch. Each module registers one line here, choosing its mock in mock mode
 * (lib/mock.ts, mocks/<module>.ts):
 *   taxStatuses: dev && mocked('taxStatuses') ? createTaxStatusesMock({ role: MOCK_ROLE }) : createTaxStatusesClient(request),
 * See "Adding a module" in packages/types/README.md.
 */
/** One documents mock, shared with the library mock so an upload confirms against it. */
// One leads mock, shared by the sequences mock (it adds a sequence's steps to the lead).
const leadPipelineMock =
  dev && mocked('leadPipeline')
    ? createLeadPipelineMock({ role: MOCK_ROLE, empty: mockedEmpty('leadPipeline') })
    : null;
// Failable, so a spec can slow `documents.list` (Tax Planning C14's loading state).
const documentsMock =
  dev && mocked('documents')
    ? failable('documents', createDocumentsMock({ role: MOCK_ROLE }))
    : null;
/** One locations mock, shared with the Settings Overview mock (its Location Management rows). */
const locationsMock =
  dev && mocked('locations')
    ? createLocationsMock({ role: MOCK_ROLE, empty: mockedEmpty('locations') })
    : null;

/** One clients client and one catalog, shared with the package Test Checkout mock. */
const clientsClient =
  dev && mocked('clients')
    ? failable('clients', createClientsMock({ role: MOCK_ROLE }))
    : createClientsClient(request);
const servicesPricingClient =
  dev && mocked('servicesPricing')
    ? // F08-S: the catalog can be made to fail (`fv-mock-fail`).
      failable(
        'servicesPricing',
        createServicesPricingMock({ role: MOCK_ROLE, empty: mockedEmpty('servicesPricing') }),
      )
    : createServicesPricingClient(request);

export const api = {
  ...createApiClient(options),
  // The signed-in user and their firm (`me`, `currentBusiness`), for the layouts in mock mode.
  ...(dev && mocked('me') ? createMeMock() : {}),
  taxStatuses:
    dev && mocked('taxStatuses')
      ? createTaxStatusesMock({ role: MOCK_ROLE })
      : createTaxStatusesClient(request),
  /** The firm's team: roles, deactivate, resend invites (docs/api/team.yaml). Invites: staffAuth. */
  team: dev && mocked('team') ? sharedTeamMock(MOCK_ROLE) : createTeamClient(request),
  /** Staff Management (R42 contract): directory, Create/Edit Staff, security, documents, import. */
  staff:
    dev && mocked('staff')
      ? createStaffMock({ role: MOCK_ROLE, empty: mockedEmpty('staff') })
      : createStaffClient(request, options.baseUrl),
  /** My Profile's Security card (SM14 part B): my own sessions and password, any staff role. */
  mySecurity:
    dev && mocked('mySecurity') ? createMySecurityMock() : createMySecurityClient(request),
  /** SM14 part C, SEC-6: the firm's two-factor requirement and its security administrators. */
  mfaPolicy: dev && mocked('mfaPolicy') ? createMfaPolicyMock() : createMfaPolicyClient(request),
  /** Teams & Departments and the org chart (R42 contract). Mock shares api.staff's rows. */
  departments:
    dev && mocked('departments')
      ? createDepartmentsMock({ role: MOCK_ROLE, empty: mockedEmpty('departments') })
      : createDepartmentsClient(request),
  /** Roles and the permission grid (R42 contract): Create Staff step 2, Settings > Users & Roles. */
  roles:
    dev && mocked('roles')
      ? createRolesMock({ role: MOCK_ROLE, empty: mockedEmpty('roles') })
      : createRolesClient(request),
  /** Settings > Locations (R1's contract): the firm's offices, their people, hours and schedules. */
  locations: locationsMock ?? createLocationsClient(request),
  /** Settings > Overview (R42 contract). */
  settingsOverview:
    dev && mocked('settingsOverview')
      ? createSettingsOverviewMock({
          role: MOCK_ROLE,
          empty: mockedEmpty('settingsOverview'),
          ...(locationsMock ? { locations: locationsMock } : {}),
        })
      : createSettingsOverviewClient(request),
  /** Settings > Company Profile & Branding beyond api.settings (R42 contract). */
  branding:
    dev && mocked('branding')
      ? createBrandingMock({ role: MOCK_ROLE, empty: mockedEmpty('branding') })
      : createBrandingClient(request),
  /** Settings > Users & Roles: the user table, KPIs, export, Invite User (R42 contract). */
  users:
    dev && mocked('users')
      ? failable('users', createUsersMock({ role: MOCK_ROLE, empty: mockedEmpty('users') }))
      : createUsersClient(request, download),
  /** Settings, the setup wizard, and the firm's Terms and Privacy (docs/api/settings.yaml). */
  settings:
    dev && mocked('settings')
      ? createSettingsMock({ role: MOCK_ROLE, noLegal: mockedEmpty('legal') })
      : createSettingsClient(request),
  /** Settings > Client Portal > Features: the portal tabs on and off; the portal menu reads them. */
  portalTabs:
    dev && mocked('portalTabs')
      ? createPortalTabsMock({ role: MOCK_ROLE })
      : createPortalTabsClient(request),
  /** Client Portal > Contact Information (PRT-3), and the portal's contact card (`mine`). */
  /** Settings > Client Portal > Announcements (CP-3c, CP-3d, CP-3i): Owner and Admin. */
  portalAnnouncementSettings:
    dev && mocked('portalAnnouncementSettings')
      ? createPortalAnnouncementSettingsMock({ role: MOCK_ROLE })
      : createPortalAnnouncementSettingsClient(request),
  portalContact:
    dev && mocked('portalContact')
      ? createPortalContactMock({ role: MOCK_ROLE })
      : createPortalContactClient(request),
  /** Company Profile's Request Change: legal name, EIN and licensing, changed only by Firmivra. */
  /** Help & Support's in-app message to the Firmivra team (D2): any member. */
  supportMessages:
    dev && mocked('supportMessages')
      ? createSupportMessagesMock()
      : createSupportMessagesClient(request),
  /** Settings > Requests from Firmivra (SA-FRM-F06): Firmivra's requests to the Owner. */
  firmivraRequests:
    dev && mocked('firmivraRequests')
      ? createFirmivraRequestsMock({ role: MOCK_ROLE, empty: mockedEmpty('firmivraRequests') })
      : createFirmivraRequestsClient(request),
  /** Settings > Payments' Invoice Defaults, Reminders & Automations, Taxes & Fees (IP-F13). */
  paymentPreferences:
    dev && mocked('paymentPreferences')
      ? failable('paymentPreferences', createPaymentPreferencesMock({ role: MOCK_ROLE }))
      : createPaymentPreferencesClient(request),
  profileChanges:
    dev && mocked('profileChanges')
      ? createProfileChangesMock({ role: MOCK_ROLE, empty: mockedEmpty('profileChanges') })
      : createProfileChangesClient(request),
  /** Settings > Billing & Subscriptions: the firm's Firmivra plan, usage, invoices and requests. */
  firmBilling:
    dev && mocked('firmBilling')
      ? failable(
          'firmBilling',
          createFirmBillingMock({ role: MOCK_ROLE, empty: mockedEmpty('firmBilling') }),
        )
      : createFirmBillingClient(request, options.baseUrl),
  /** Pending client sign-ups, approve and decline (docs/api/client-auth.yaml). */
  clientSignUps:
    dev && mocked('clientSignUps')
      ? createClientSignUpsMock({ role: MOCK_ROLE })
      : createClientSignUpsClient(request),
  /** Client records (R10): firm side. */
  // R34: wired to its existing mock (mocks/clients.ts), which no module had registered yet.
  clients: clientsClient,
  /** A client's portal access and the firm's invitation (Business Advisory B3). */
  portalInvitations:
    dev && mocked('portalInvitations')
      ? createPortalInvitationsMock()
      : createPortalInvitationsClient(request),
  /** The firm workspace's Client Portal module: one client's portal, switched (R60). */
  clientPortal:
    dev && mocked('clientPortal') ? createClientPortalMock() : createClientPortalClient(request),
  /** The firm's one tag list for Leads and Clients (L5, L6). */
  tags: dev && mocked('tags') ? createTagsMock({ role: MOCK_ROLE }) : createTagsClient(request),
  engagements:
    dev && mocked('engagements')
      ? createEngagementsMock({ role: MOCK_ROLE })
      : createEngagementsClient(request),
  /** Tax returns per client and year (R10): firm side. */
  taxReturns:
    dev && mocked('taxReturns')
      ? failable('taxReturns', createTaxReturnsMock({ role: MOCK_ROLE }))
      : createTaxReturnsClient(request),
  /** Tax Returns workspace (R55 contract): overview, a return's workspace, review and e-file. */
  taxReturnWorkspace:
    dev && mocked('taxReturnWorkspace')
      ? createTaxReturnWorkspaceMock({ role: MOCK_ROLE, empty: mockedEmpty('taxReturnWorkspace') })
      : createTaxReturnWorkspaceClient(request),
  /** Begin Online leads (R11): the firm's inbox, convert and decline. */
  leads: dev && mocked('leads') ? createLeadsMock({ role: MOCK_ROLE }) : createLeadsClient(request),
  /** Leads page and Lead Profile (R43 contract): pipeline, follow-ups, activity, convert to client. */
  // Leads R2 7: in mock mode, `fv-mock-fail` can fail its calls (lib/mock.ts `failable`).
  leadPipeline: leadPipelineMock
    ? failable('leadPipeline', leadPipelineMock)
    : createLeadPipelineClient(request),
  /** Lead follow-up sequences (R55, Leads R2 19): templates, and applying one to a lead. */
  leadSequences:
    dev && mocked('leadSequences') && leadPipelineMock
      ? createLeadSequencesMock(leadPipelineMock, MOCK_ROLE)
      : createLeadSequencesClient(request),
  /** Leads R2 16 (R55): bulk import (mapped, checked, then created) and export (scoped CSV). */
  leadTransfer:
    dev && mocked('leadTransfer') && leadPipelineMock
      ? createLeadTransferMock(leadPipelineMock, MOCK_ROLE)
      : createLeadTransferClient(request),
  /** Intake Forms workspace (R43 contract): dashboard, builder, send, review, templates, settings. */
  intakeForms:
    dev && mocked('intakeForms')
      ? failable(
          'intakeForms',
          createIntakeFormsMock({ role: MOCK_ROLE, empty: mockedEmpty('intakeForms') }),
        )
      : createIntakeFormsClient(request),
  /** A client's intakes (R11's GET /business/clients/{id}/intakes): the return's Intake Form card. */
  intakes: dev && mocked('intakes') ? createIntakesMock() : createIntakesClient(request),
  /** Services & Pricing (R43 contract): services, categories, packages, promotions. */
  servicesPricing: servicesPricingClient,
  /** Legal entities for catalog services and invoice identity; payment accounts stay firm-wide. */
  businessEntities:
    dev && mocked('businessEntities')
      ? createBusinessEntitiesMock()
      : createBusinessEntitiesClient(request),
  /** The firm dashboard's numbers (R30). */
  dashboard:
    dev && mocked('dashboard')
      ? failable('dashboard', createDashboardMock())
      : createDashboardClient(request),
  /** Client records (R10): the signed-in client's own, per firm (portal). */
  myProfile: (firmSlug: string) =>
    dev && mocked('myProfile') ? myProfileMock(firmSlug) : createMyProfileClient(request, firmSlug),
  myServices: (firmSlug: string) =>
    dev && mocked('myServices')
      ? myServicesMock(firmSlug)
      : createMyServicesClient(request, firmSlug),
  myTaxReturns: (firmSlug: string) =>
    dev && mocked('myTaxReturns')
      ? createMyTaxReturnsMock()
      : createMyTaxReturnsClient(request, firmSlug),
  /** Appointments (R12): types, working hours and blocked time, and the firm's calendar. */
  appointmentTypes:
    dev && mocked('appointmentTypes')
      ? failable('appointmentTypes', createAppointmentTypesMock({ role: MOCK_ROLE }))
      : createAppointmentTypesClient(request),
  availability:
    dev && mocked('availability')
      ? failable('availability', createAvailabilityMock({ role: MOCK_ROLE }))
      : createAvailabilityClient(request),
  appointments:
    dev && mocked('appointments')
      ? failable('appointments', createAppointmentsMock({ role: MOCK_ROLE }))
      : createAppointmentsClient(request),
  /** Appointments workspace (R42 contract): KPIs, agenda views, the full scheduling form, availability panel. */
  scheduling:
    dev && mocked('scheduling')
      ? // Dashboard Review Two V6: Send Reminder can be made to fail (`fv-mock-fail`).
        failable(
          'scheduling',
          createSchedulingMock({ role: MOCK_ROLE, empty: mockedEmpty('scheduling') }),
        )
      : createSchedulingClient(request),
  /** Appointments A3 (R55): the firm's waitlist requests, and its switch and mode. */
  appointmentWaitlist:
    dev && mocked('appointmentWaitlist')
      ? createAppointmentWaitlistMock({ role: MOCK_ROLE, empty: mockedEmpty('scheduling') })
      : createAppointmentWaitlistClient(request),
  /** Appointments Review 2 (A2): Settings > Appointment Settings' rooms and equipment. */
  appointmentResources:
    dev && mocked('appointmentResources')
      ? createAppointmentResourcesMock({ role: MOCK_ROLE })
      : createAppointmentResourcesClient(request),
  /** Appointments (R12): the signed-in client's own, per firm (portal). */
  myAppointments: (firmSlug: string) =>
    dev && mocked('myAppointments')
      ? failable('myAppointments', myAppointmentsMock(firmSlug))
      : createMyAppointmentsClient(request, firmSlug),
  /** Appointments A3 (R55): the signed-in client's waitlist for earlier times. */
  myWaitlist: (firmSlug: string) =>
    dev && mocked('myWaitlist')
      ? myWaitlistMock(firmSlug)
      : createMyWaitlistClient(request, firmSlug),
  /** Review 2 (Appointments row 3): a type behind its public booking link, before sign-in. */
  publicBooking: (firmSlug: string) =>
    dev && mocked('publicBooking')
      ? publicBookingMock(firmSlug)
      : createPublicBookingClient(request, firmSlug),
  /** Content (R12): resources, tips and external links; the portal reads published ones. */
  content:
    dev && mocked('content')
      ? createContentMock({ role: MOCK_ROLE })
      : createContentClient(request),
  myContent: (firmSlug: string) =>
    dev && mocked('myContent') ? myContentMock(firmSlug) : createMyContentClient(request, firmSlug),
  /** Calculators (R12): the firm's settings, and the portal's enabled calculators. */
  calculators:
    dev && mocked('calculators')
      ? createCalculatorsMock({ role: MOCK_ROLE })
      : createCalculatorsClient(request),
  myCalculators: (firmSlug: string) =>
    dev && mocked('myCalculators')
      ? myCalculatorsMock(firmSlug)
      : createMyCalculatorsClient(request, firmSlug),
  /** Calculators (R14): the firm's enabled calculators for the public pages, no sign-in. */
  publicCalculators: (firmSlug: string) =>
    dev && mocked('myCalculators')
      ? myCalculatorsMock(firmSlug)
      : createPublicCalculatorsClient(request, firmSlug),
  /** Documents (R5): a client's files and document requests, for the firm. Upload with uploadFile(). */
  documents: documentsMock ?? createDocumentsClient(request),
  /** Documents (R55 contract): the firm-wide library, requests dashboard, folders and settings. */
  documentLibrary:
    dev && mocked('documentLibrary')
      ? createDocumentLibraryMock({
          documents: documentsMock ?? createDocumentsMock({ role: MOCK_ROLE }),
          empty: mockedEmpty('documentLibrary'),
        })
      : createDocumentLibraryClient(request),
  /** Documents (R5): the signed-in client's own files and requests, per firm (portal). */
  myDocuments: (firmSlug: string) =>
    dev && mocked('myDocuments')
      ? myDocumentsMock(firmSlug)
      : createMyDocumentsClient(request, firmSlug),
  /** Client Portal Review One SP-1: a package's public page, read without signing in. */
  publicPackages: (firmSlug: string) => createPublicPackagesClient(request, firmSlug),
  /** Services & Pricing Review 3 (R3/R10, R13): the signed-in client's checkout of a package. */
  packageCheckout: (firmSlug: string) => createPackageCheckoutClient(request, firmSlug),
  /** Services & Pricing Review 3 R9: the firm's test checkout of a package (no charge, no notice). */
  packageTestCheckout:
    dev && mocked('servicesPricing')
      ? createPackageTestCheckoutMock(
          servicesPricingClient,
          async (id) => (await clientsClient.get(id)).displayName,
        )
      : createPackageTestCheckoutClient(request),
  /** Client Portal Review One T16: the tasks the firm shows this client (portal Requests area). */
  myTasks: (firmSlug: string) => createMyTasksClient(request, firmSlug),
  /** Tasks (R12): the firm's to-dos for its clients (client record Tasks tab, workspaces). */
  // Dashboard Review Two V6: completing a task can be made to fail (`fv-mock-fail`).
  tasks:
    dev && mocked('tasks')
      ? failable('tasks', announcingTasksMock(createTasksMock({ role: MOCK_ROLE })))
      : createTasksClient(request),
  /**
   * Payroll (R39): payroll clients, workers, runs, filings and reports. Mock:
   * NEXT_PUBLIC_API_MOCK=payroll (mocks/payroll.ts, R56).
   */
  payroll:
    dev && mocked('payroll')
      ? failable(
          'payroll',
          createPayrollMock({
            role: MOCK_ROLE,
            empty: mockedEmpty('payroll'),
            // Review 2 (B01): a report names the file uploaded through the documents mock.
            ...(documentsMock
              ? {
                  documentName: async (id: string) => (await documentsMock.get(id)).fileName,
                  // Flow-N8: a generated report's file, filed and shared in the documents mock.
                  files: { add: addMockGeneratedDocument, share: shareMockGeneratedDocument },
                }
              : {}),
          }),
        )
      : createPayrollClient(request, download),
  /**
   * Compliance & Deadlines (R57): deadlines, calendars, recurrences, rules, logs, settings. Mock:
   * NEXT_PUBLIC_API_MOCK=compliance (mocks/compliance.ts, R56).
   */
  compliance:
    dev && mocked('compliance')
      ? createComplianceMock({
          role: MOCK_ROLE,
          empty: mockedEmpty('compliance'),
          // CD-F06: an attachment uploaded through the documents mock keeps its name.
          ...(documentsMock
            ? { documentName: async (id: string) => (await documentsMock.get(id)).fileName }
            : {}),
        })
      : createComplianceClient(request),
  /**
   * Tasks module (R55): overview, create/edit, checklist, templates and recurring series. Mock:
   * NEXT_PUBLIC_API_MOCK=taskWork (mocks/tasks-work.ts, R56).
   */
  taskWork:
    dev && mocked('taskWork')
      ? failable(
          'taskWork',
          announcingTasksMock(
            createTaskWorkMock({ role: MOCK_ROLE, empty: mockedEmpty('taskWork') }),
          ),
        )
      : createTaskWorkClient(request),
  /**
   * Templates (R55): the library, categories, merge fields, branding, import and the starter
   * templates. Mock: NEXT_PUBLIC_API_MOCK=templates (mocks/templates.ts, R56).
   */
  templates:
    dev && mocked('templates')
      ? createTemplatesMock({ role: MOCK_ROLE, empty: mockedEmpty('templates') })
      : createTemplatesClient(request),
  /** R3-R02: the persisted agreement-to-Firm-Sign handoff and its field mapping. */
  templateLinks:
    dev && mocked('templates')
      ? createTemplateLinksMock({ role: MOCK_ROLE })
      : createTemplateLinksClient(request),
  /** R3-R05: the no-login announcement unsubscribe page at /{slug}/unsubscribe (public). */
  announcementUnsubscribe:
    dev && mocked('templates')
      ? announcementUnsubscribeMock()
      : createAnnouncementUnsubscribeClient(request),
  /** R3-R05: the portal client's own announcement preference (My Profile). */
  myAnnouncementPreferences: (firmSlug: string) =>
    dev && mocked('myNotifications')
      ? myAnnouncementPreferencesMock(firmSlug)
      : createMyAnnouncementPreferencesClient(request, firmSlug),
  /** Bookkeeping (R38): clients, connections, periods and the close, reconciliations and reports. Mock: NEXT_PUBLIC_API_MOCK=bookkeeping (mocks/bookkeeping.ts, R56). */
  bookkeeping:
    dev && mocked('bookkeeping')
      ? createBookkeepingMock({ role: MOCK_ROLE, empty: mockedEmpty('bookkeeping') })
      : createBookkeepingClient(request),
  /** Bookkeeping Terms (R55): a bookkeeping client's engagement terms, versions, notices and history. */
  bookkeepingTerms:
    dev && mocked('bookkeepingTerms')
      ? createBookkeepingTermsMock()
      : createBookkeepingTermsClient(request),
  /** Client Portal BK-CP3: the signed-in client's bookkeeping terms under My Services (portal). */
  myBookkeepingTerms: (firmSlug: string) =>
    dev && mocked('myBookkeepingTerms')
      ? myBookkeepingTermsMock(firmSlug)
      : createMyBookkeepingTermsClient(request, firmSlug),
  /**
   * Automations (R55): overview, rules and their versions, rule templates, logs and settings.
   * Mock: NEXT_PUBLIC_API_MOCK=automations (mocks/automations.ts, R56).
   */
  automations:
    dev && mocked('automations')
      ? createAutomationsMock({ role: MOCK_ROLE, empty: mockedEmpty('automations') })
      : createAutomationsClient(request),
  /**
   * Reports (R55): the dashboard, report detail, custom builder, saved reports, exports and
   * schedules. Real API only until its mock is written.
   */
  reports:
    dev && mocked('reports')
      ? createReportsMock({ role: MOCK_ROLE, empty: mockedEmpty('reports') })
      : createReportsClient(request),
  /**
   * Business Advisory & Development (R55): overview, advisory clients, business plans, goals,
   * financial analysis, action plans and resources. Mocked with NEXT_PUBLIC_API_MOCK=advisory.
   */
  advisory:
    dev && mocked('advisory')
      ? createAdvisoryMock({ role: MOCK_ROLE, empty: mockedEmpty('advisory') })
      : createAdvisoryClient(request),
  /**
   * Integrations (R55): the main page, marketplace, connect and configure, manage a connection,
   * requests and Custom API. Real API only until its mock is written.
   */
  integrations: createIntegrationsClient(request),
  /**
   * Tax Planning & Strategy (R55): overview, plans, strategy library, opportunities, calculator,
   * calendar and resources. Real API only until its mock is written.
   */
  taxPlanning:
    dev && mocked('taxPlanning')
      ? createTaxPlanningMock({ role: MOCK_ROLE, empty: mockedEmpty('taxPlanning') })
      : createTaxPlanningClient(request, binary),
  /** Tax Planning Review 2: the member's own Project Deadlines and the ones shared with them. */
  projectDeadlines:
    dev && mocked('projectDeadlines')
      ? createProjectDeadlinesMock({ role: MOCK_ROLE, empty: mockedEmpty('projectDeadlines') })
      : createProjectDeadlinesClient(request),
  /**
   * Communications (R55): overview, the composer for email, text and announcements, recipients
   * and segments, review and send, results and consent. Mock: NEXT_PUBLIC_API_MOCK=communications
   * (mocks/communications.ts, R56).
   */
  communications:
    dev && mocked('communications')
      ? createCommunicationsMock({ role: MOCK_ROLE, empty: mockedEmpty('communications') })
      : createCommunicationsClient(request),
  /** Workspaces (R12): Bookkeeping and Tax Planning, with their reports. */
  workspaces:
    dev && mocked('workspaces')
      ? createWorkspacesMock({ role: MOCK_ROLE })
      : createWorkspacesClient(request),
  /** Workspaces (R12): a client's published reports in My Services, per firm (portal). */
  myReports: (firmSlug: string) =>
    dev && mocked('myReports') ? myReportsMock(firmSlug) : createMyReportsClient(request, firmSlug),
  /** Intake agreements (R14): the firm's versioned agreements and their PDF originals. */
  agreements:
    dev && mocked('agreements')
      ? createAgreementsMock({ role: MOCK_ROLE, empty: mockedEmpty('agreements') })
      : createAgreementsClient(request),
  /** Intake agreements (R14): what a Begin Online visitor signs before the form submits (public). */
  publicAgreements: (firmSlug: string) =>
    dev && mocked('publicAgreements')
      ? publicAgreementsMock(firmSlug)
      : createPublicAgreementsClient(request, firmSlug),
  /** Intake agreements (R14): what the signed-in client signs for one of their portal intakes. */
  myIntakeAgreements: (firmSlug: string) =>
    dev && mocked('myIntakeAgreements')
      ? myIntakeAgreementsMock(firmSlug)
      : createMyIntakeAgreementsClient(request, firmSlug),
  /** Audit log viewer (R12): the firm's own log, for the Owner and Admins. */
  auditLog:
    dev && mocked('auditLog')
      ? failable('auditLog', createAuditLogMock({ role: MOCK_ROLE }))
      : createAuditLogClient(request, download),
  /** Super Admin Audit & Security (R55): the cross-firm event log, alerts, notes and the security policy. The screens call it through audit-security/_components/audit-api.ts (mock: mocks/admin-audit-security.ts). */
  adminAudit: createAdminAuditClient(request),
  /** Super Admin Reports & Analytics (R55): overview, tabs, firm reports, the builder and saved reports. */
  adminReports: createAdminReportsClient(request),
  /** Super Admin System Settings (R55): sections, branding, features, retention, maintenance, defaults. */
  adminSettings: createAdminSettingsClient(request),
  /** SA-SYS-F8: the firm's own value and lock for each governed setting (Owner and Admin). */
  settingPolicies: createSettingPoliciesClient(request),
  /** Support access (R8): Firmivra Support's requests to the firm; Owner and Admin read, an Owner decides. */
  supportAccess:
    dev && mocked('supportAccess')
      ? createSupportAccessMock({ role: MOCK_ROLE })
      : createSupportAccessClient(request),
  /** Support access (R8): a Super Admin's requests to firms (admin site). */
  adminSupportAccess:
    dev && mocked('adminSupportAccess')
      ? createAdminSupportAccessMock()
      : createAdminSupportAccessClient(request),
  /** Super Admin Support (R60 on R0's B2): tickets, Ticket Detail and Support Settings. Mock: mocks/admin-support.ts until the screens switch. */
  adminSupport: createAdminSupportClient(request),
  /** Super Admin Billing (R60 on R0's B3): Firmivra bills firms. Mock: mocks/admin-billing.ts until the screens switch. */
  adminBilling: createAdminBillingClient(request),
  /** Super Admin Leads & CRM (Q35): consent, nurture journeys and demo bookings. */
  adminCrm: dev && mocked('adminCrm') ? createAdminCrmMock() : createAdminCrmClient(request),
  /** Super Admin Website Management (Q35): authorized embed origins and embed snippets. */
  adminWebsite:
    dev && mocked('adminWebsite') ? createAdminWebsiteMock() : createAdminWebsiteClient(request),
  /** The public website's Packages & Pricing (FIR-70 H05): the active plans, signed out. */
  publicPlans:
    dev && mocked('publicPlans')
      ? failable('publicPlans', createPublicPlansMock({ empty: mockedEmpty('publicPlans') }))
      : createPublicPlansClient(request),
  /** The public website's Schedule Demo (FIR-70 H07): a request for available demo times. */
  publicDemoRequests:
    dev && mocked('publicDemoRequests')
      ? failable('publicDemoRequests', createPublicDemoRequestsMock())
      : createPublicDemoRequestsClient(request),
  /** The public website's forms (FIR-70 H08, H11, H12, H13): questions, inquiries, support, callback and integration requests. */
  publicInquiries:
    dev && mocked('publicInquiries')
      ? failable('publicInquiries', createPublicInquiriesMock())
      : createPublicInquiriesClient(request),
  /** Super Admin: Leads & CRM > Website Inquiries, and the website rows of Integrations > Requests. */
  adminWebsiteInquiries:
    dev && mocked('adminWebsiteInquiries')
      ? failable('adminWebsiteInquiries', createAdminWebsiteInquiriesMock())
      : createAdminWebsiteInquiriesClient(request),
  /** Super Admin Sales (R60 on R0's B5 and D1): the Sales Center and the pipeline. Mock: mocks/admin-sales.ts until the screens switch. */
  adminSales: createAdminSalesClient(request),
  /** Super Admin Subscriptions (R60 on R0's stage A, B3 and the MRR rollup): the cards, the table and the detail panel. Mock: mocks/admin-subscriptions.ts until the screen switches. */
  adminSubscriptions: createAdminSubscriptionsClient(request),
  /** Super Admin Team (R60 on R0's stage A org chart): the directory, Add and Edit Team Member. Mock: mocks/admin-team.ts until the screens switch. */
  adminTeam: createAdminTeamClient(request),
  /** Notifications (R6): the signed-in member's bell and preferences (docs/api/notifications.yaml). */
  notifications:
    dev && mocked('notifications') ? createNotificationsMock() : createNotificationsClient(request),
  /** The signed-in member's mobile number and its verification by text (R60). */
  staffPhone:
    dev && mocked('staffPhone')
      ? createStaffPhoneMock({ role: MOCK_ROLE })
      : createStaffPhoneClient(request),
  /**
   * My Profile's own details (Dashboard Review 2, R2 NEW2): the Owner edits their name and job
   * title. Mock: NEXT_PUBLIC_API_MOCK=staffProfile (mocks/staff-profile.ts).
   */
  staffProfile:
    dev && mocked('staffProfile')
      ? createStaffProfileMock({ role: MOCK_ROLE })
      : createStaffMyProfileClient(request),
  /** Notifications (R6): the signed-in client's own, per firm (portal). Same calls as `notifications`. */
  /** Announcements published to the signed-in client from Communications (portal). */
  myAnnouncements: (firmSlug: string) =>
    dev && mocked('myAnnouncements')
      ? myAnnouncementsMock()
      : createMyAnnouncementsClient(request, firmSlug),
  myNotifications: (firmSlug: string) =>
    dev && mocked('myNotifications')
      ? myNotificationsMock(firmSlug)
      : createMyNotificationsClient(request, firmSlug),
  /** Firm applications (R4): the public apply form, and the Super Admin's applications, firms and dashboard. */
  firmApplications:
    dev && mocked('firmApplications')
      ? createFirmApplicationsMock()
      : createFirmApplicationsClient(request),
  /**
   * Super Admin integrations (R56 on R0's B8): dashboard, platform integrations, catalog, API keys,
   * webhooks, logs, usage. Mock mode: the contract over Tumit's mock (mocks/admin-integrations-api).
   */
  adminIntegrations:
    dev && mocked('adminIntegrations')
      ? createAdminIntegrationsMock()
      : createAdminIntegrationsClient(request),
  /** Super Admin communications (R56 on R0's B6): the inbox, New Message, templates. */
  adminCommunications:
    dev && mocked('adminCommunications')
      ? createAdminCommunicationsMock()
      : createAdminCommunicationsClient(request),
  /** Super Admin broadcasts, audiences and files (R56 on R0's B6). Same mock key as the inbox. */
  adminBroadcasts:
    dev && mocked('adminCommunications')
      ? createAdminBroadcastsMock()
      : createAdminBroadcastsClient(request),
  /** Super Admin notifications (R56 on R0's B1): the member's notification center and bell. */
  /** A firm's Company Profile Request Changes and applying one (R56, Super Admin firm page). */
  adminFirmProfile:
    dev && mocked('adminFirmProfile')
      ? createAdminFirmProfileMock()
      : createAdminFirmProfileClient(request),
  adminNotifications:
    dev && mocked('adminNotifications')
      ? createAdminNotificationsMock()
      : createAdminNotificationsClient(request),
  /** Invoices (R7): the firm's invoices with lines; create, send, cancel (docs/api/invoices.yaml). */
  invoices:
    dev && mocked('invoices')
      ? failable('invoices', createInvoicesMock({ role: MOCK_ROLE }))
      : createInvoicesClient(request),
  /** Invoices (R7): the signed-in client's invoices and Pay Now (Stripe checkout), per firm (portal). */
  myInvoices: (firmSlug: string) =>
    dev && mocked('myInvoices')
      ? myInvoicesMock(firmSlug)
      : createMyInvoicesClient(request, firmSlug),
  /** Payments (R7): Settings > Payments, the firm's Stripe Connect onboarding (docs/api/invoices.yaml). */
  paymentsSetup:
    dev && mocked('paymentsSetup')
      ? createPaymentsSetupMock({ role: MOCK_ROLE, stage: MOCK_PAYMENTS_STAGE })
      : createPaymentsSetupClient(request),
  /** Firm Sign (R13): signature requests for the firm; `status()` for the menu (docs/api/esign.yaml). */
  esign:
    dev && mocked('esign')
      ? createEsignMock({ role: MOCK_ESIGN_ROLE ?? MOCK_ROLE })
      : createEsignClient(request, options.baseUrl),
  /** Firm Sign (R13): the signed-in client's Signature center, per firm (portal). */
  mySignatures: (firmSlug: string) =>
    dev && mocked('mySignatures')
      ? mySignaturesMock(firmSlug)
      : createMySignaturesClient(request, firmSlug),
  /** P4-8: the signed-in client's tax plans (portal Tax Plans). */
  myTaxPlans: (firmSlug: string) =>
    dev && mocked('myTaxPlans')
      ? myTaxPlansMock(firmSlug)
      : createMyTaxPlansClient(request, firmSlug),
  /** BA-CP: the signed-in client's Business Advisory under My Services (portal). */
  myAdvisory: (firmSlug: string) =>
    dev && mocked('myAdvisory')
      ? myAdvisoryMock(firmSlug)
      : createMyAdvisoryClient(request, firmSlug),
  /** The signed-out invitation page at /{slug}/invitation (Business Advisory B3). */
  portalInvitation: (firmSlug: string) =>
    dev && mocked('portalInvitation')
      ? portalInvitationMock(firmSlug)
      : createPortalInvitationClient(request, firmSlug),
  /** Begin Online (R11): the public intake on a firm's portal site, without an account. */
  beginOnline: (firmSlug: string) =>
    dev && mocked('beginOnline')
      ? beginOnlineMock(firmSlug)
      : createBeginOnlineClient(request, firmSlug),
  /** Intake forms (R11): the signed-in client's Intake Forms tab, per firm (portal). */
  myIntakes: (firmSlug: string) =>
    dev && mocked('myIntakes') ? myIntakesMock(firmSlug) : createMyIntakesClient(request, firmSlug),
  /** Settings > Lead assignment (R55, Leads R2 17): rules that give a new lead its owner. */
  leadRouting: dev && mocked('leadRouting') ? leadRoutingMock() : createLeadRoutingClient(request),
  /** A lead's secure intake link (R55): the form a firm emailed a lead, at /{slug}/form (public). */
  intakeLink: (firmSlug: string) =>
    dev && mocked('intakeLink')
      ? intakeLinkMock(firmSlug)
      : createIntakeLinkClient(request, firmSlug),
  /** An invoice email's View or Pay link (Client Portal Review 3 R10), at /{slug}/pay (public). */
  payLink: (firmSlug: string) =>
    dev && mocked('payLink') ? payLinkMock(firmSlug) : createPayLinkClient(request, firmSlug),
  /** Firm Sign (R13): the signer pages at /{slug}/sign, no account (a link plus a code). */
  signing: (firmSlug: string) =>
    dev && mocked('signing')
      ? createSigningMock(firmSlug)
      : createSigningClient(request, firmSlug, options.baseUrl),
  /** Messages (R20): the firm's threads with its clients; read state and unread counts (docs/api/messages.yaml). */
  messages:
    dev && mocked('messages')
      ? failable(
          'messages',
          createMessagesMock({ role: MOCK_ROLE, documents: documentsMock ?? undefined }),
        )
      : createMessagesClient(request),
  /** Messages (R20): the firm's internal notes on a client. Never shown in the portal. */
  clientNotes:
    dev && mocked('clientNotes')
      ? createClientNotesMock({ role: MOCK_ROLE })
      : createClientNotesClient(request),
  /** Messages (R20): the signed-in client's messages with the firm, per firm (portal). */
  myMessages: (firmSlug: string) =>
    dev && mocked('myMessages')
      ? failable('myMessages', myMessagesMock(firmSlug))
      : createMyMessagesClient(request, firmSlug),
  /** Messages (R20): the signed-in login's private note and its reminder, per firm (portal). */
  myNotes: (firmSlug: string) =>
    dev && mocked('myNotes') ? myNotesMock(firmSlug) : createMyNotesClient(request, firmSlug),
  /**
   * Payroll Review 3 Flow-N3: the signed-in client's pay periods to confirm (No Changes or Submit
   * Changes), per firm (portal). Mock: NEXT_PUBLIC_API_MOCK=myPayrollConfirmations.
   */
  myPayrollConfirmations: (firmSlug: string) =>
    dev && mocked('myPayrollConfirmations')
      ? myPayrollConfirmationsMock(firmSlug)
      : createMyPayrollConfirmationsClient(request, firmSlug),
  /**
   * Compliance Review 3, D02: the signed-in client's fiscal year-end and prior-year liability tax
   * year, per firm (portal My Profile). Mock: NEXT_PUBLIC_API_MOCK=myFiscalYear.
   */
  myFiscalYear: (firmSlug: string) =>
    dev && mocked('myFiscalYear')
      ? myFiscalYearMock(firmSlug)
      : createMyFiscalYearClient(request, firmSlug),
  /**
   * Compliance Review 3, D01: the signed-in client's preferred schedule for each service, per firm
   * (portal My Profile). Mock: NEXT_PUBLIC_API_MOCK=mySchedules.
   */
  mySchedules: (firmSlug: string) =>
    dev && mocked('mySchedules')
      ? mySchedulesMock(firmSlug)
      : createMySchedulesClient(request, firmSlug),
};
