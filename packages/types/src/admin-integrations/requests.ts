import { z } from 'zod';
import { clearable, SearchText, text } from '../clients/text.js';
import { IntegrationRequestStatus } from '../db-enums.js';

// Integrations Review 3 (R07, B02, O13): the Super Admin reviews the integration requests firms
// send (Request an integration on the firm's marketplace and My requests). Routes:
// /api/v1/admin/integrations/requests... (the Super Admin site's session only).
// - The list across firms, newest first, by status, firm and provider or reference (IR-01A1E79C).
// - One request: every field the firm sent, its firm and requester, the Super Admin's internal
//   note (never shown to the firm: the firm's own answers have no such field) and its history.
// - A change of status and/or internal note. Under Review, Available and Declined tell the firm: one
//   in-app notice each for the requester and the firm's active Owners and Admins, sent by the
//   platform shortly after the save, recorded in the audit trail with each recipient and the
//   event. Every other status shows only on the firm's My requests.
// Responses are plain objects (a field the API adds later is dropped); requests are strict.

const DateTime = z.iso.datetime({ offset: true });
const count = z.number().int().min(0);

export const AdminIntegrationRequestId = z.uuid();

/**
 * The statuses that tell the firm when a request moves to them (R07, O13; Octavia, Dec 31): one
 * in-app notice each. New, Planned and In development never send one.
 */
export const INTEGRATION_REQUEST_NOTICE_STATUSES = [
  'REVIEWING',
  'AVAILABLE',
  'DECLINED',
] as const satisfies readonly IntegrationRequestStatus[];
export const isIntegrationRequestNoticeStatus = (
  status: IntegrationRequestStatus,
): status is (typeof INTEGRATION_REQUEST_NOTICE_STATUSES)[number] =>
  (INTEGRATION_REQUEST_NOTICE_STATUSES as readonly string[]).includes(status);

/** The longest internal note (the database's own limit). */
export const INTEGRATION_REQUEST_NOTE_MAX = 2_000;

/**
 * GET /admin/integrations/requests. `search` matches the provider's name, or a reference
 * (`IR-01A1E79C`, its eight characters, or the request's full id). `firm` is a firm's id (the
 * firm picker: GET /admin/integrations/firm-options).
 */
export const ListAdminIntegrationRequestsQuery = z.strictObject({
  search: SearchText.optional(),
  status: IntegrationRequestStatus.optional(),
  firm: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});
export type ListAdminIntegrationRequestsQuery = z.input<typeof ListAdminIntegrationRequestsQuery>;

/** The person who sent the request; a login that no longer exists reads "Former member". */
export const AdminIntegrationRequester = z.object({
  userId: z.uuid(),
  name: z.string(),
  email: z.string().nullable(),
});
export type AdminIntegrationRequester = z.infer<typeof AdminIntegrationRequester>;

/** One row of the list. */
export const AdminIntegrationRequestRow = z.object({
  id: z.uuid(),
  /** IR-01A1E79C: what the firm sees on its My requests. */
  reference: z.string(),
  firm: z.object({ id: z.uuid(), name: z.string() }),
  providerName: z.string(),
  category: z.string().nullable(),
  requestedBy: AdminIntegrationRequester,
  status: IntegrationRequestStatus,
  statusChangedAt: DateTime.nullable(),
  createdAt: DateTime,
});
export type AdminIntegrationRequestRow = z.infer<typeof AdminIntegrationRequestRow>;

export const ListAdminIntegrationRequestsResponse = z.object({
  items: z.array(AdminIntegrationRequestRow).max(100),
  total: count,
  page: count.min(1),
  pageSize: count.min(1),
});
export type ListAdminIntegrationRequestsResponse = z.infer<
  typeof ListAdminIntegrationRequestsResponse
>;

/** Why a due notice was not sent (O13: the audit trail says why). */
export const IntegrationRequestNoticeSkip = z.enum([
  /** The requester is no longer an active member of the firm. */
  'REQUESTER_INACTIVE',
  /** The status moved on before the notice went out (a later change decides). */
  'STATUS_CHANGED',
  /** The requester was already told this same status. */
  'ALREADY_TOLD',
]);
export type IntegrationRequestNoticeSkip = z.infer<typeof IntegrationRequestNoticeSkip>;

/** One entry of a request's history, oldest first (B02 trace, O13 audit). */
export const AdminIntegrationRequestEvent = z.object({
  id: z.string(),
  at: DateTime,
  kind: z.enum(['SUBMITTED', 'STATUS_CHANGED', 'NOTE_CHANGED', 'NOTICE_SENT', 'NOTICE_SKIPPED']),
  /** Who did it: the requester, a Super Admin, or "Firmivra platform" for a notice. */
  actor: z.string(),
  /** STATUS_CHANGED: from and to. NOTICE_*: `to` is the status the notice is about. */
  from: IntegrationRequestStatus.nullable(),
  to: IntegrationRequestStatus.nullable(),
  /** NOTICE_*: who it was for. */
  recipient: z.object({ userId: z.uuid(), name: z.string() }).nullable(),
  /** NOTICE_SENT: how it reached them. */
  channel: z.enum(['IN_APP']).nullable(),
  /** NOTICE_SKIPPED: why. */
  reason: IntegrationRequestNoticeSkip.nullable(),
});
export type AdminIntegrationRequestEvent = z.infer<typeof AdminIntegrationRequestEvent>;

/** GET /admin/integrations/requests/:id, and the answer to a change. */
export const AdminIntegrationRequestDetail = AdminIntegrationRequestRow.extend({
  websiteUrl: z.string().nullable(),
  connectTo: z.string(),
  businessReason: z.string().nullable(),
  /** The Super Admin's own note: never shown to the firm. */
  internalNote: z.string().nullable(),
  /** A notice is due and goes out within a minute or so. */
  noticePending: z.boolean(),
  history: z.array(AdminIntegrationRequestEvent),
});
export type AdminIntegrationRequestDetail = z.infer<typeof AdminIntegrationRequestDetail>;

/**
 * PATCH /admin/integrations/requests/:id: the status, the internal note, or both. Saving the
 * status it already has changes nothing (and tells nobody again); `internalNote` null or '' clears
 * it.
 */
export const UpdateAdminIntegrationRequest = z
  .strictObject({
    status: IntegrationRequestStatus.optional(),
    internalNote: clearable(text(INTEGRATION_REQUEST_NOTE_MAX, 'many')),
  })
  .refine(
    (o) => o.status !== undefined || o.internalNote !== undefined,
    'Change the status or the note',
  );
export type UpdateAdminIntegrationRequest = z.input<typeof UpdateAdminIntegrationRequest>;
