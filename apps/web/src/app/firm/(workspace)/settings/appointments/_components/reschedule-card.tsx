'use client';

import type { AppointmentNoticeSettings } from '@firmivra/types';
import { Button, Toggle } from '@firmivra/ui';
import { CalendarX } from '@phosphor-icons/react';
import { useState } from 'react';
import { PageState } from '../../../../../../components/page-state';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { SettingsCard } from '../../_components/settings-parts';

/** The firm's appointment settings row (GET/PUT /business/appointments/settings). */
const SETTINGS = ['appointment-settings'] as const;

/**
 * Appointments Review 4 R13: Block same-day rescheduling. When on, a client cannot move an
 * appointment to another time on the same day from the portal (or an email's Reschedule link);
 * another day is fine, and cancelling stays available. Staff can still move it. Off by default.
 * Owner and Admin (the page's own rule; the API answers Staff 403).
 */
export function RescheduleCard() {
  const settings = useApiQuery(SETTINGS, () => api.scheduling.noticeSettings());
  return (
    <SettingsCard
      title="Client Rescheduling"
      subtitle="What clients can change themselves from their portal and appointment emails."
      icon={CalendarX}
      testId="reschedule-card"
    >
      <PageState query={settings}>{(saved) => <RescheduleForm saved={saved} />}</PageState>
    </SettingsCard>
  );
}

function RescheduleForm({ saved }: { saved: AppointmentNoticeSettings }) {
  const [blocked, setBlocked] = useState(saved.blockSameDayReschedule);
  const [note, setNote] = useState('');
  const save = useApiMutation(
    (blockSameDayReschedule: boolean) =>
      api.scheduling.setNoticeSettings({ blockSameDayReschedule }),
    { invalidate: SETTINGS },
  );
  return (
    <form
      noValidate
      aria-label="Client rescheduling settings"
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setNote('');
        save.mutate(blocked, {
          onSuccess: (after) =>
            setNote(
              after.blockSameDayReschedule
                ? 'Saved. Clients can move an appointment to another day only.'
                : 'Saved. Clients can move an appointment to any free time.',
            ),
        });
      }}
    >
      <div className="flex items-center justify-between gap-4">
        <div className="flex flex-col">
          <span className="text-sm font-semibold text-heading">Block same-day rescheduling</span>
          <span className="text-xs text-muted">
            Clients cannot move an appointment to another time on the same day. Another day is fine,
            cancelling stays available, and your team can still move it.
          </span>
        </div>
        <Toggle label="Block same-day rescheduling" checked={blocked} onChange={setBlocked} />
      </div>
      {save.error ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(save.error, {
            FORBIDDEN: 'Only owners and admins can change appointment settings.',
          })}
        </p>
      ) : note ? (
        <p role="status" className="text-sm text-success" data-testid="reschedule-saved">
          {note}
        </p>
      ) : null}
      <Button
        type="submit"
        className="self-start"
        disabled={blocked === saved.blockSameDayReschedule || save.isPending}
      >
        {save.isPending ? 'Saving…' : 'Save Rescheduling'}
      </Button>
    </form>
  );
}
