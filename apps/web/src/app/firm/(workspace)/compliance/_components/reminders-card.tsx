'use client';

import type { ComplianceDeadline } from '@firmivra/types';
import { Bell, PaperPlaneTilt } from '@phosphor-icons/react';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { useMyGrants } from '../../../../../lib/my-grants';
import { useApiMutation } from '../../../../../lib/query';
import { COMPLIANCE_KEY, quiet, subtle } from './compliance-shared';
import { MODE_LABEL, remindersToDrafts } from './deadline-dialogs';
import { DetailCard } from './detail-card';
import { SendReminderDialog } from './send-reminder-dialog';

/**
 * The deadline's reminders and where they come from (Compliance Review 3, D04): the firm default,
 * which the deadline follows while it is open, or its own, which replace the default until
 * removed. Send Reminder Now sends one by hand and changes neither.
 */
export function RemindersCard({
  deadline: d,
  open,
  note,
  onEdit,
  onDone,
  onError,
}: {
  deadline: ComplianceDeadline | undefined;
  open: boolean;
  note: string;
  onEdit: () => void;
  onDone: (text: string) => void;
  onError: (error: unknown) => void;
}) {
  const can = useMyGrants();
  const [sending, setSending] = useState(false);
  const restore = useApiMutation((id: string) => api.compliance.useDefaultReminders(id), {
    invalidate: [...COMPLIANCE_KEY],
  });
  return (
    <DetailCard title="Reminders" testId="detail-reminders">
      {d ? (
        <p className="mb-3 text-sm font-medium text-heading" data-testid="reminder-source">
          {d.remindersInherited
            ? open
              ? 'Inherited from the firm default'
              : 'Inherited from the firm default when this deadline closed'
            : 'Set on this deadline: they replace the firm default'}
        </p>
      ) : null}
      {d && d.reminders.length > 0 ? (
        <ul className="flex flex-col gap-2 text-sm text-heading">
          {remindersToDrafts(d.reminders).map((r) => (
            <li key={r.key} className="flex items-center gap-2">
              <Bell aria-hidden weight="fill" className="size-4 shrink-0 text-action" />
              {r.days} {r.days === '1' ? 'day' : 'days'} before ({MODE_LABEL[r.mode]})
            </li>
          ))}
        </ul>
      ) : (
        <p className={quiet}>
          {!d
            ? note
            : d.remindersInherited
              ? 'The firm default has no reminders.'
              : 'No reminders are set.'}
        </p>
      )}
      {d && open ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={subtle} onClick={onEdit}>
            Edit Reminders
          </button>
          {d.remindersInherited ? null : (
            <button
              type="button"
              className={subtle}
              disabled={restore.isPending}
              onClick={() =>
                restore.mutate(d.id, {
                  onSuccess: () => onDone('This deadline follows the firm default reminders.'),
                  onError,
                })
              }
            >
              Use Firm Default
            </button>
          )}
          {can('COMPLIANCE', 'EDIT') ? (
            <button type="button" className={subtle} onClick={() => setSending(true)}>
              <PaperPlaneTilt aria-hidden weight="fill" className="size-4" /> Send Reminder Now
            </button>
          ) : null}
        </div>
      ) : null}
      {d && sending ? (
        <SendReminderDialog
          deadlineId={d.id}
          deadlineName={d.name}
          onClose={() => setSending(false)}
        />
      ) : null}
    </DetailCard>
  );
}
