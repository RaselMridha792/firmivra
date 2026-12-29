'use client';

import {
  type ComplianceInternalTarget,
  type ComplianceTarget,
  scheduledDayFor,
  serviceScheduleText,
} from '@firmivra/types';
import { Button, Modal } from '@firmivra/ui';
import { useState } from 'react';
import { useFirm } from '../../../../../components/firm-context';
import { ScheduleRow } from '../../../../../components/schedule-row';
import { api } from '../../../../../lib/api';
import { useMyGrants } from '../../../../../lib/my-grants';
import { useApiQuery } from '../../../../../lib/query';
import { COMPLIANCE_ERRORS, COMPLIANCE_KEY, dayText, quiet, subtle } from './compliance-shared';
import { DetailCard, Facts } from './detail-card';
import { TARGET_SOURCE, targetBasis, targetText } from './internal-target';

const useTarget = (deadlineId: string) =>
  useApiQuery([...COMPLIANCE_KEY, 'deadline', deadlineId, 'target'], () =>
    api.compliance.deadlineTarget(deadlineId),
  );

/** Why the target is that day, when the schedule alone does not say it. */
function targetNote(t: ComplianceTarget, other: ComplianceInternalTarget | null): string {
  if (!t.service) {
    return 'This deadline is not tied to one of the client’s services, so no schedule applies. Choose the engagement in Edit to use one.';
  }
  if (!t.schedule) {
    return other
      ? 'No schedule is on file for this service.'
      : 'No schedule is on file for this service, so the target is the official due date.';
  }
  if (t.source === 'FIRM_DATE') {
    return 'The scheduled day comes after the due date your firm set on this deadline, so the target is that date.';
  }
  return scheduledDayFor(t.schedule, t.officialDueOn) > t.officialDueOn
    ? 'The scheduled day comes after the official due date, so the target is the official due date.'
    : 'The target is for your team only. The official due date does not change.';
}

/**
 * Compliance Review 3, D01: the firm's target date for this deadline, which schedule gave it and
 * where that schedule is changed. It is always shown apart from the official due date. With no
 * schedule, `internal` (the header's target: the firm's own date or a lead time) is the target.
 */
export function TargetDateCard({
  deadlineId,
  clientId,
  internal,
}: {
  deadlineId: string;
  clientId: string;
  internal: ComplianceInternalTarget | null;
}) {
  const query = useTarget(deadlineId);
  const can = useMyGrants();
  const [open, setOpen] = useState<'client' | 'firm'>();
  const t = query.data;
  const other = t && !t.schedule ? internal : null;
  const edit = can('COMPLIANCE', 'EDIT');
  return (
    <DetailCard title="Target Date" testId="detail-target">
      {t ? (
        <>
          <Facts
            rows={[
              ['Target date', other ? targetText(other) : dayText(t.targetOn)],
              ['Comes from', other ? targetBasis(other) : TARGET_SOURCE[t.source]],
              ['Service', t.service?.name ?? '—'],
              ['Schedule', t.schedule ? serviceScheduleText(t.schedule) : '—'],
              ['Official due date', dayText(t.officialDueOn)],
            ]}
          />
          <p className={`${quiet} mt-2`}>{targetNote(t, other)}</p>
        </>
      ) : (
        <p className={quiet}>
          {query.isPending ? 'Loading…' : 'The target date is not available right now.'}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={subtle} onClick={() => setOpen('client')}>
          Client Schedules
        </button>
        <button type="button" className={subtle} onClick={() => setOpen('firm')}>
          Firm Defaults
        </button>
      </div>
      {open === 'client' ? (
        <ClientSchedulesDialog clientId={clientId} edit={edit} onClose={() => setOpen(undefined)} />
      ) : null}
      {open === 'firm' ? <FirmSchedulesDialog onClose={() => setOpen(undefined)} /> : null}
    </DetailCard>
  );
}

const Close = ({ onClose }: { onClose: () => void }) => (
  <Button variant="secondary" onClick={onClose}>
    Close
  </Button>
);

/** The client's schedule for each of their services, with what the client chose themselves. */
function ClientSchedulesDialog({
  clientId,
  edit,
  onClose,
}: {
  clientId: string;
  edit: boolean;
  onClose: () => void;
}) {
  const query = useApiQuery([...COMPLIANCE_KEY, 'client-schedules', clientId], () =>
    api.compliance.clientSchedules(clientId),
  );
  const items = query.data?.items;
  return (
    <Modal
      open
      title="Client Schedules"
      subtitle="The client's portal preference counts first, then the schedule you set here, then their intake answer, then the firm default."
      onClose={onClose}
      footer={<Close onClose={onClose} />}
    >
      <div className="grid gap-3" data-testid="client-schedules">
        {!items || items.length === 0 ? (
          <p className={quiet}>
            {items
              ? 'This client has no current service.'
              : query.isPending
                ? 'Loading…'
                : 'The schedules are not available right now.'}
          </p>
        ) : null}
        {items?.map((i) => (
          <div key={i.service.id} className="grid min-w-0 gap-2">
            <ScheduleRow
              service={i.service}
              value={i.client}
              none="No schedule set by your team"
              note={`In use now: ${i.schedule ? `${serviceScheduleText(i.schedule)} (${TARGET_SOURCE[i.source]})` : TARGET_SOURCE[i.source]}.`}
              disabled={!edit}
              errors={COMPLIANCE_ERRORS}
              invalidate={COMPLIANCE_KEY}
              save={(serviceId, schedule) =>
                schedule
                  ? api.compliance.saveClientSchedule(clientId, serviceId, schedule)
                  : api.compliance.removeClientSchedule(clientId, serviceId)
              }
            />
            {i.portal || i.intake ? (
              <ul className="list-disc pl-5 text-xs text-muted" data-testid="schedule-other">
                {i.portal ? (
                  <li>Client’s portal preference: {serviceScheduleText(i.portal)}.</li>
                ) : null}
                {i.intake ? <li>Intake answer: {serviceScheduleText(i.intake)}.</li> : null}
              </ul>
            ) : null}
          </div>
        ))}
      </div>
    </Modal>
  );
}

/**
 * The firm's default schedule for each service, for clients with none of their own. It moves the
 * target of all of them, so Owners and Admins change it and Staff read it.
 */
export function FirmSchedulesDialog({ onClose }: { onClose: () => void }) {
  const { role } = useFirm();
  const can = useMyGrants();
  const manager = role === 'OWNER' || role === 'ADMIN';
  const edit = manager && can('COMPLIANCE', 'EDIT');
  const query = useApiQuery([...COMPLIANCE_KEY, 'firm-schedules'], () =>
    api.compliance.firmSchedules(),
  );
  const items = query.data?.items;
  return (
    <Modal
      open
      title="Firm Default Schedules"
      subtitle="Used for a client's service when the client has no schedule of their own."
      onClose={onClose}
      footer={<Close onClose={onClose} />}
    >
      <div className="grid gap-3" data-testid="firm-schedules">
        {manager ? null : <p className={quiet}>Only Owners and Admins can change these.</p>}
        {!items || items.length === 0 ? (
          <p className={quiet}>
            {items
              ? 'Your firm has no services yet.'
              : query.isPending
                ? 'Loading…'
                : 'The schedules are not available right now.'}
          </p>
        ) : null}
        {items?.map((i) => (
          <ScheduleRow
            key={i.service.id}
            service={i.service}
            value={i.schedule}
            none="No firm default"
            disabled={!edit}
            errors={COMPLIANCE_ERRORS}
            invalidate={COMPLIANCE_KEY}
            save={(serviceId, schedule) =>
              schedule
                ? api.compliance.saveFirmSchedule(serviceId, schedule)
                : api.compliance.removeFirmSchedule(serviceId)
            }
          />
        ))}
      </div>
    </Modal>
  );
}
