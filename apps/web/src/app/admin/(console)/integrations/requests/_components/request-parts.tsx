'use client';

import {
  type AdminIntegrationRequestEvent,
  INTEGRATION_REQUEST_STATUS_LABELS,
  type IntegrationRequestNoticeSkip,
  type IntegrationRequestStatus,
} from '@firmivra/types';
import { Badge, type BadgeTone } from '@firmivra/ui';

// Integrations Review 3 (R07, B02, O13): the words the Integration Requests page uses for a
// request's status and its history. The labels are the firm's own (My requests), so both sides
// say the same thing.

export const REQUEST_STATUSES = [
  'NEW',
  'REVIEWING',
  'PLANNED',
  'IN_DEVELOPMENT',
  'AVAILABLE',
  'DECLINED',
] as const satisfies readonly IntegrationRequestStatus[];

export const statusLabel = (status: IntegrationRequestStatus) =>
  INTEGRATION_REQUEST_STATUS_LABELS[status];

const TONES: Record<IntegrationRequestStatus, BadgeTone> = {
  NEW: 'info',
  REVIEWING: 'info',
  PLANNED: 'neutral',
  IN_DEVELOPMENT: 'purple',
  AVAILABLE: 'success',
  DECLINED: 'danger',
};

export function RequestStatusBadge({ status }: { status: IntegrationRequestStatus }) {
  return <Badge tone={TONES[status]}>{statusLabel(status)}</Badge>;
}

const SKIP_REASONS: Record<IntegrationRequestNoticeSkip, string> = {
  REQUESTER_INACTIVE: 'the requester is no longer an active member of the firm',
  STATUS_CHANGED: 'the status changed again before it went out',
  ALREADY_TOLD: 'the firm was already told this status',
};

/** One line of a request's history, in plain words. */
export function historyLine(event: AdminIntegrationRequestEvent): string {
  const to = event.to ? statusLabel(event.to) : '';
  switch (event.kind) {
    case 'SUBMITTED':
      return `${event.actor} sent the request`;
    case 'STATUS_CHANGED':
      return `${event.actor} changed the status from ${event.from ? statusLabel(event.from) : 'none'} to ${to}`;
    case 'NOTE_CHANGED':
      return `${event.actor} updated the internal note`;
    case 'NOTICE_SENT':
      return `${event.recipient?.name ?? 'The requester'} was told: ${to} (in-app notice)`;
    case 'NOTICE_SKIPPED':
      return `No ${to} notice sent${event.reason === 'REQUESTER_INACTIVE' ? ' to the requester' : ''}: ${event.reason ? SKIP_REASONS[event.reason] : 'not needed'}`;
  }
}
