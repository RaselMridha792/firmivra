'use client';

import type { ReportRecipient } from '@firmivra/types';
import { Checkbox, Input } from '@firmivra/ui';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { RP_KEY } from './reports-shared';

/** Reports Review 3 row 05: why a team member cannot be chosen, beside their name. */
export const RECIPIENT_REASONS: Record<NonNullable<ReportRecipient['reason']>, string> = {
  NOT_ACTIVE: 'Their account is not active',
  DATA_NOT_ALLOWED: 'Only Owners and Admins can receive this report’s data',
};

/** Who in the firm may receive a report on this data source, the eligible first. */
export const useRecipients = (dataSource: string) =>
  useApiQuery([...RP_KEY, 'recipients', dataSource], () => api.reports.recipients({ dataSource }));

/** The first few names; more than this many get a search box. */
const SHORT = 8;

/**
 * Schedule Report's Send To (Reports Review 3 row 05): every member, the ones who may not receive
 * this report disabled with the reason, and the rule beside the typed addresses. The server
 * decides again on save.
 */
export function ScheduleRecipients({
  dataSource,
  users,
  onUsers,
  emails,
  onEmails,
}: {
  dataSource: string;
  users: readonly string[];
  onUsers: (ids: string[]) => void;
  emails: string;
  onEmails: (value: string) => void;
}) {
  const list = useRecipients(dataSource);
  const [term, setTerm] = useState('');
  const all = list.data?.items ?? [];
  const shown = all.filter((m) => m.name.toLowerCase().includes(term.trim().toLowerCase()));
  return (
    <fieldset className="flex flex-col gap-1" data-testid="schedule-recipients">
      <legend className="mb-1 text-sm font-semibold text-heading">Send to</legend>
      <p className="text-sm text-muted" data-testid="recipient-rule">
        {list.data?.restricted
          ? 'This report has money or team data, so only active Owners and Admins of your firm can receive it.'
          : 'Only active members of your firm can receive reports.'}
      </p>
      {all.length > SHORT ? (
        <Input
          label="Search team members"
          type="search"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
        />
      ) : null}
      {list.isPending ? (
        <p role="status" className="text-sm text-muted">
          Loading your team…
        </p>
      ) : list.isError ? (
        <p role="alert" className="text-sm text-danger">
          Your team could not be loaded. Close this and try again, or type an address below.
        </p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted">No team member matches.</p>
      ) : (
        <div className="max-h-64 overflow-y-auto">
          {shown.map((m) => (
            <Checkbox
              key={m.userId}
              label={m.reason ? `${m.name} (${RECIPIENT_REASONS[m.reason]})` : m.name}
              disabled={!!m.reason}
              className={m.reason ? 'text-muted' : ''}
              checked={!m.reason && users.includes(m.userId)}
              onChange={(e) =>
                onUsers(
                  e.target.checked ? [...users, m.userId] : users.filter((x) => x !== m.userId),
                )
              }
            />
          ))}
        </div>
      )}
      <Input
        label="Other email addresses (separated by commas)"
        value={emails}
        aria-describedby="recipient-emails-help"
        onChange={(e) => onEmails(e.target.value)}
      />
      <p id="recipient-emails-help" className="text-xs text-muted">
        Use the sign-in email of someone who can receive this report. An address outside your firm
        is refused, and nothing is scheduled.
      </p>
    </fieldset>
  );
}
