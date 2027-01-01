import {
  integrationRequestReference,
  IntegrationRequestNoticeSkip,
  IntegrationRequestStatus,
  type NotificationEvent,
} from '@firmivra/types';
import { z } from 'zod';

// Integrations Review 3 (R07, B02, O13): the trail of a firm's integration request after it is
// sent. The Super Admin's changes are platform audit rows (admin scope, AdminIntegrationRequests
// Service); a change to Under Review, Available or Declined is a decision whose notice is due. The platform's
// notice job (IntegrationRequestNoticeJob) answers each due decision once: a row for each person it
// told (the recipient and event), or the reason it told nobody. Every row names the request (entity), its
// firm and its requester (subject), so the request's history and the Audit & Security trail show
// them. Never the note's text, only whether there is one.

/** The audit rows' record type: the request (`integration_requests`). */
export const INTEGRATION_REQUEST_ENTITY = 'integration_request';

export const INTEGRATION_REQUEST_ACTIONS = {
  /** A Super Admin changed the status (from, to; `noticeDue` when it tells the requester). */
  statusChanged: 'integrations.request.status_changed',
  /** A Super Admin set, changed or cleared the internal note (never its text). */
  noteChanged: 'integrations.request.note_changed',
  /** The platform told the requester (recipient, event, channel, notification). */
  noticeSent: 'integrations.request.notice_sent',
  /** The platform sent no notice for a due decision, and why. */
  noticeSkipped: 'integrations.request.notice_skipped',
} as const;

/** The bell event of a decision: the requester, Owners and Admins, one each per decision. */
export const INTEGRATION_REQUEST_NOTICE_EVENT =
  'integration-request.decided' satisfies NotificationEvent;

/** "IR-01A1E79C · Gusto": how the trail names a request (its target label). */
export const integrationRequestLabel = (id: string, providerName: string) =>
  `${integrationRequestReference(id)} · ${providerName}`;

/** A status change's metadata. */
export const StatusChangeMeta = z.object({
  reference: z.string().optional(),
  from: IntegrationRequestStatus,
  to: IntegrationRequestStatus,
  noticeDue: z.boolean(),
});
export type StatusChangeMeta = z.infer<typeof StatusChangeMeta>;

/** A notice row's metadata: what it was about, and how it went out or why it did not. */
export const NoticeMeta = z.object({
  status: IntegrationRequestStatus,
  event: z.string().optional(),
  channel: z.literal('IN_APP').optional(),
  notificationId: z.string().optional(),
  reason: IntegrationRequestNoticeSkip.optional(),
});
export type NoticeMeta = z.infer<typeof NoticeMeta>;
