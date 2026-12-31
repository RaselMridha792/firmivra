'use client';

import type {
  ComplianceReminderChannel,
  ReminderBlock,
  ReminderClientBlock,
  ReminderNowPreview,
  ReminderRecipient,
  ReminderSend,
} from '@firmivra/types';
import { Badge, Button, Checkbox, Modal } from '@firmivra/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { COMPLIANCE_ERRORS, COMPLIANCE_KEY, quiet, stamp } from './compliance-shared';

const CHANNEL: Record<ComplianceReminderChannel, string> = {
  IN_APP: 'In-app notification',
  EMAIL: 'Email',
  SMS: 'Text message',
};
const BLOCKED: Record<ReminderBlock, string> = {
  CLOSED: 'This deadline is closed, so no reminder can be sent. Reopen it first.',
  ARCHIVED: 'This deadline is archived, so no reminder can be sent.',
  NO_ASSIGNEE:
    'Nobody is assigned to this deadline, so there is no one to remind. Reassign it to a team member first.',
  ASSIGNEE_UNAVAILABLE:
    'The assigned team member is no longer active or no longer works with this client. Reassign the deadline first.',
};
const CLIENT_BLOCKED: Record<ReminderClientBlock, string> = {
  NOT_VISIBLE: 'The client cannot be reminded: this deadline is not visible to them.',
  NO_LOGIN: 'The client cannot be reminded: they have no active portal login.',
};

const ways = (r: ReminderRecipient) =>
  r.channels.map((c) => (c === 'EMAIL' ? `Email to ${r.email}` : CHANNEL[c]));

function Recipient({ role, who }: { role: string; who: ReminderRecipient }) {
  return (
    <div className="min-w-0 text-sm" data-testid="reminder-recipient">
      <p className="font-semibold text-heading">
        {who.name} <span className="font-normal text-muted">({role})</span>
      </p>
      <ul className="mt-1 list-disc pl-5 text-text">
        {ways(who).map((w) => (
          <li key={w} className="break-words">
            {w}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Compliance Review 3, Send Reminder Now: one reminder by hand. It shows the exact people and
 * channels first and sends only on Send Reminder. One request id is made for the open dialog, so
 * a second click, or Try Again after a failed email, never reaches anyone twice.
 */
export function SendReminderDialog({
  deadlineId,
  deadlineName,
  onClose,
}: {
  deadlineId: string;
  deadlineName: string;
  onClose: () => void;
}) {
  const previewKey = [...COMPLIANCE_KEY, 'deadline', deadlineId, 'reminder-now'];
  const client = useQueryClient();
  const query = useApiQuery(previewKey, () => api.compliance.reminderNowPreview(deadlineId));
  const [requestId] = useState(() => crypto.randomUUID());
  const [toClient, setToClient] = useState(false);
  const send = useApiMutation(
    (p: ReminderNowPreview) =>
      api.compliance.sendReminderNow(deadlineId, {
        requestId,
        staffUserId: p.staff?.id ?? '',
        clientAccountId: toClient && p.client ? p.client.id : null,
      }),
    { invalidate: [...COMPLIANCE_KEY] },
  );
  const p = query.data;
  const result = send.data;
  // Never send on a preview that is being read again: its people may have changed.
  const ready = p && !query.isFetching && p.blocked === null && p.staff !== null;
  const finished = result !== undefined && result.failed === 0;
  return (
    <Modal
      open
      title="Send Reminder Now"
      subtitle={deadlineName}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {result ? 'Close' : 'Cancel'}
          </Button>
          {finished ? null : (
            <Button
              data-testid="reminder-send"
              disabled={!ready || send.isPending}
              onClick={() =>
                p &&
                send.mutate(p, {
                  // The people may have changed: opening the dialog again reads them anew.
                  onError: () =>
                    client.invalidateQueries({ queryKey: previewKey, refetchType: 'none' }),
                })
              }
            >
              {send.isPending ? 'Sending…' : result ? 'Try Again' : 'Send Reminder'}
            </Button>
          )}
        </>
      }
    >
      <div className="grid gap-4" data-testid="reminder-now">
        {!p ? (
          <p className={quiet}>
            {query.isPending ? 'Loading…' : 'The reminder is not available right now.'}
          </p>
        ) : p.blocked ? (
          <p
            role="status"
            className="rounded-lg bg-warning-soft p-3 text-sm text-heading"
            data-testid="reminder-blocked"
          >
            {BLOCKED[p.blocked]}
          </p>
        ) : (
          <>
            <div className="grid gap-3 rounded-lg border border-divider p-3">
              <h3 className="text-sm font-semibold text-heading">This reminder goes to</h3>
              {p.staff ? <Recipient role="assigned team member" who={p.staff} /> : null}
              {toClient && p.client ? (
                <Recipient role="client’s main portal login" who={p.client} />
              ) : null}
            </div>
            {p.client ? (
              <Checkbox
                label={`Also remind the client (${p.client.name})`}
                checked={toClient}
                disabled={send.isPending || result !== undefined}
                onChange={(e) => setToClient(e.target.checked)}
              />
            ) : p.clientBlocked ? (
              <p className="text-sm text-muted" data-testid="reminder-client-blocked">
                {CLIENT_BLOCKED[p.clientBlocked]}
              </p>
            ) : null}
            <p className="text-sm text-muted">
              It names the deadline and its official due date. The regular reminders stay as they
              are.
            </p>
          </>
        )}
        {result ? (
          <div role="status" className="grid gap-1 text-sm" data-testid="reminder-result">
            <p className={`font-medium ${finished ? 'text-success' : 'text-danger'}`}>
              {finished
                ? 'Reminder sent.'
                : 'Some of it did not go out. Try Again sends only the parts that failed.'}
            </p>
            <ul className="list-disc pl-5 text-text">
              {result.results.map((r) => (
                <li key={`${r.to}-${r.channel}`}>
                  {CHANNEL[r.channel]} to {r.recipient}: {r.status === 'SENT' ? 'sent' : 'not sent'}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {send.error ? (
          <p role="alert" className="text-sm font-medium text-danger">
            {errorMessage(send.error, COMPLIANCE_ERRORS)}
          </p>
        ) : null}
        {p && p.history.length > 0 ? <History items={p.history} /> : null}
      </div>
    </Modal>
  );
}

function History({ items }: { items: ReminderSend[] }) {
  return (
    <div data-testid="reminder-history">
      <h3 className="mb-2 text-sm font-semibold text-heading">Sent before</h3>
      <ul className="flex flex-col gap-2 text-sm text-text">
        {items.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0">
              {CHANNEL[s.channel]} to {s.recipient}
              <span className="block text-xs text-muted">
                {stamp(s.sentAt)}
                {s.sentBy ? ` by ${s.sentBy}` : ', scheduled reminder'}
                {s.deliveredLaterAt ? `, delivered on a retry ${stamp(s.deliveredLaterAt)}` : ''}
              </span>
            </span>
            <Badge tone={s.status === 'SENT' || s.deliveredLaterAt ? 'success' : 'danger'}>
              {s.status === 'SENT' ? 'Sent' : s.deliveredLaterAt ? 'Sent later' : 'Not sent'}
            </Badge>
          </li>
        ))}
      </ul>
    </div>
  );
}
