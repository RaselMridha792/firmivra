'use client';

import type { ComplianceDeadline } from '@firmivra/types';
import { type ReactNode, useState } from 'react';
import { ChecklistFromTemplate } from '../../../../../components/checklist-from-template';
import { ClientMessageDialog } from '../../../../../components/client-message-dialog';
import { api } from '../../../../../lib/api';
import { useMyGrants } from '../../../../../lib/my-grants';
import { useApiQuery } from '../../../../../lib/query';
import { COMPLIANCE_ERRORS, COMPLIANCE_KEY, dayText, quiet, subtle } from './compliance-shared';
import { deadlineChecklist, deadlineEscalation, withDueDate } from './deadline-checklists';
import { DetailCard } from './detail-card';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <span className="text-heading">{label}</span>
      {children}
    </div>
  );
}

/**
 * Templates Review 3 M16: the firm's own words for one open deadline. A reminder the client reads
 * in their portal, an escalation (an internal task for an Owner or Admin) and a checklist (an
 * internal task), each from a template staff review first. The scheduled reminders, Send Reminder
 * Now and the escalation settings are not changed.
 */
export function DeadlineTemplatesCard({
  deadline: d,
  onDone,
}: {
  deadline: ComplianceDeadline;
  onDone: (text: string) => () => void;
}) {
  const can = useMyGrants();
  const [writing, setWriting] = useState(false);
  const team = useApiQuery([...COMPLIANCE_KEY, 'team'], () => api.team.list());
  if (!can('COMPLIANCE', 'EDIT')) return null;
  const managers = (team.data ?? [])
    .filter((m) => m.status === 'ACTIVE' && (m.role === 'OWNER' || m.role === 'ADMIN'))
    .map((m) => ({ userId: m.user.id, name: m.user.name }));
  return (
    <DetailCard title="Use Your Templates" testId="deadline-templates">
      <div className="flex flex-col gap-3">
        <Row label="Reminder to the client">
          {d.clientVisible ? (
            <button type="button" className={subtle} onClick={() => setWriting(true)}>
              Write a Reminder
            </button>
          ) : (
            <span className={quiet}>This deadline is not visible to the client.</span>
          )}
        </Row>
        <Row label="Deadline checklist">
          <ChecklistFromTemplate
            client={d.client}
            deadlineId={d.id}
            choices={[deadlineChecklist(d)]}
            target="Deadline checklist"
          />
        </Row>
        <Row label="Escalation to a manager">
          {managers.length > 0 ? (
            <ChecklistFromTemplate
              client={d.client}
              deadlineId={d.id}
              choices={[deadlineEscalation(d, managers)]}
              target="Deadline escalation"
            />
          ) : (
            <span className={quiet}>
              {team.isPending ? 'Loading…' : 'The list of managers is not available right now.'}
            </span>
          )}
        </Row>
      </div>
      {writing ? (
        <ClientMessageDialog
          client={d.client}
          about={`${d.name}, due ${dayText(d.dueOn)}`}
          kind="PORTAL_MESSAGE"
          errors={COMPLIANCE_ERRORS}
          testId="deadline-message"
          title="Remind the Client"
          subject={`Reminder: ${d.name}`.slice(0, 200)}
          target="Deadline reminder"
          engagementId={d.engagementId ?? undefined}
          fill={(text) => withDueDate(text, d.dueOn)}
          sendLabel="Send Reminder"
          onClose={() => setWriting(false)}
          onSent={() => {
            setWriting(false);
            onDone('The reminder was sent to the client’s portal.')();
          }}
        />
      ) : null}
    </DetailCard>
  );
}
