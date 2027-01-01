'use client';

import {
  type AdminIntegrationRequestDetail,
  INTEGRATION_REQUEST_NOTE_MAX,
  INTEGRATION_REQUEST_REQUESTER_LABELS,
  type IntegrationRequestStatus,
  isIntegrationRequestNoticeStatus,
} from '@firmivra/types';
import { Button, Drawer, Select, Textarea, Toast } from '@firmivra/ui';
import { useState, type ReactNode } from 'react';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { adminIntegrations } from '../../_components/integrations-contract';
import { formatDateTime } from '../../_components/integration-format';
import {
  integrationErrorMessage,
  loadError,
  QuietLine,
  SkeletonLines,
} from '../../_components/integration-states';
import { historyLine, REQUEST_STATUSES, RequestStatusBadge, statusLabel } from './request-parts';

/**
 * One integration request in a side panel (Integrations Review 3, B02): everything the firm sent,
 * its firm and requester, and its history (status changes, note changes, and each notice with its
 * recipient, or why none went out). The review: a status and the internal note, which the firm
 * never sees. Under Review, Available and Declined tell the firm once (R07, O13); the other statuses only
 * show on the firm's My requests.
 */

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-0.5 py-2 sm:grid-cols-3 sm:gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 wrap-anywhere text-heading sm:col-span-2">{children}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-base font-bold text-heading">{title}</h3>
      {children}
    </section>
  );
}

const QUERY_KEY = ['admin-integrations', 'requests'] as const;

/** What the panel's Save sends: only what changed. */
function changesOf(
  detail: AdminIntegrationRequestDetail,
  status: IntegrationRequestStatus,
  note: string,
) {
  const body: { status?: IntegrationRequestStatus; internalNote?: string | null } = {};
  if (status !== detail.status) body.status = status;
  const trimmed = note.trim();
  if (trimmed !== (detail.internalNote ?? '')) body.internalNote = trimmed === '' ? null : trimmed;
  return body;
}

function ReviewForm({
  detail,
  onSaved,
  onClose,
}: {
  detail: AdminIntegrationRequestDetail;
  onSaved: (message: string) => void;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<IntegrationRequestStatus>(detail.status);
  const [note, setNote] = useState(detail.internalNote ?? '');
  const save = useApiMutation(
    (body: ReturnType<typeof changesOf>) => adminIntegrations.updateRequest(detail.id, body),
    { invalidate: QUERY_KEY },
  );
  const body = changesOf(detail, status, note);
  const changed = body.status !== undefined || body.internalNote !== undefined;
  const tells = body.status !== undefined && isIntegrationRequestNoticeStatus(body.status);

  function submit() {
    save.mutate(body, {
      onSuccess: (saved) => {
        // Octavia (Dec 24): every status change also reaches the Super Admins' notifications.
        const told = tells
          ? ` ${saved.requestedBy.name} and the firm's Owners and Admins get one in-app notice each shortly. Super Admins are notified.`
          : body.status !== undefined
            ? ` The firm sees "${INTEGRATION_REQUEST_REQUESTER_LABELS[saved.status]}" on its My requests; no notice is sent to it. Super Admins are notified.`
            : '';
        onSaved(`Saved ${saved.reference}: ${statusLabel(saved.status)}.${told}`);
      },
    });
  }

  return (
    <form
      data-testid="request-review"
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (changed && !save.isPending) submit();
      }}
    >
      <Select
        label="Status"
        value={status}
        hint="Under Review, Available and Unavailable send one in-app notice each to the requester and the firm's Owners and Admins. The other statuses only show on the firm's My requests."
        onChange={(event) =>
          setStatus(REQUEST_STATUSES.find((s) => s === event.target.value) ?? detail.status)
        }
        options={REQUEST_STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))}
      />
      <Textarea
        label="Internal note: never shown to the firm"
        rows={4}
        maxLength={INTEGRATION_REQUEST_NOTE_MAX}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        hint={`For the Firmivra team only, up to ${INTEGRATION_REQUEST_NOTE_MAX.toLocaleString('en-US')} characters.`}
      />
      {save.isError ? (
        <p role="alert" className="text-sm text-danger">
          {integrationErrorMessage(save.error)}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!changed || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </form>
  );
}

function DetailBody({
  detail,
  onSaved,
  onClose,
}: {
  detail: AdminIntegrationRequestDetail;
  onSaved: (message: string) => void;
  onClose: () => void;
}) {
  return (
    <div className="flex flex-col gap-6">
      <Section title="Request">
        <dl data-testid="request-facts" className="divide-y divide-divider text-sm">
          <Fact label="Reference">
            <span className="font-mono">{detail.reference}</span>
          </Fact>
          <Fact label="Firm">{detail.firm.name}</Fact>
          <Fact label="Tool">{detail.providerName}</Fact>
          <Fact label="Website">
            {detail.websiteUrl ? (
              <a
                href={detail.websiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-action hover:underline"
              >
                {detail.websiteUrl}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : (
              'Not given'
            )}
          </Fact>
          <Fact label="Category">{detail.category ?? 'Not given'}</Fact>
          <Fact label="What to connect">
            <span className="whitespace-pre-line">{detail.connectTo}</span>
          </Fact>
          <Fact label="Why they need it">
            <span className="whitespace-pre-line">{detail.businessReason ?? 'Not given'}</span>
          </Fact>
          <Fact label="Requested by">
            <span className="block">{detail.requestedBy.name}</span>
            {detail.requestedBy.email ? (
              <span className="block text-muted">{detail.requestedBy.email}</span>
            ) : null}
          </Fact>
          <Fact label="Submitted">{formatDateTime(detail.createdAt)}</Fact>
          <Fact label="Status">
            <span className="inline-flex flex-wrap items-center gap-2">
              <RequestStatusBadge status={detail.status} />
              {detail.statusChangedAt ? (
                <span className="text-muted">since {formatDateTime(detail.statusChangedAt)}</span>
              ) : null}
            </span>
          </Fact>
        </dl>
      </Section>

      <Section title="Review">
        {detail.noticePending ? (
          <p
            data-testid="notice-pending"
            className="rounded-control bg-info-soft p-3 text-sm text-info"
          >
            The {statusLabel(detail.status)} notice to {detail.requestedBy.name} is on its way; it
            shows in the history below once sent.
          </p>
        ) : null}
        <ReviewForm key={detail.id} detail={detail} onSaved={onSaved} onClose={onClose} />
      </Section>

      <Section title="History">
        <ol data-testid="request-history" className="divide-y divide-divider text-sm">
          {[...detail.history].reverse().map((event) => (
            <li key={event.id} className="flex flex-col gap-0.5 py-2">
              <span className="text-heading">{historyLine(event)}</span>
              <time dateTime={event.at} className="text-xs text-muted">
                {formatDateTime(event.at)}
              </time>
            </li>
          ))}
        </ol>
      </Section>
    </div>
  );
}

export function RequestDrawer({ requestId, onClose }: { requestId: string; onClose: () => void }) {
  const record = useApiQuery([...QUERY_KEY, 'detail', requestId], () =>
    adminIntegrations.getRequest(requestId),
  );
  const [saved, setSaved] = useState<string | null>(null);
  return (
    <Drawer
      open
      title="Integration Request"
      subtitle={record.data ? `${record.data.reference} · ${record.data.providerName}` : undefined}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        {saved ? <Toast message={saved} onDismiss={() => setSaved(null)} /> : null}
        {record.isPending ? (
          <SkeletonLines rows={8} label="Loading the request" />
        ) : record.isError ? (
          <QuietLine>{loadError(record.error)}</QuietLine>
        ) : (
          <DetailBody detail={record.data} onSaved={setSaved} onClose={onClose} />
        )}
      </div>
    </Drawer>
  );
}
