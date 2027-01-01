'use client';

import { roleCan } from '@firmivra/types';
import { Button } from '@firmivra/ui';
import { ChatCircle } from '@phosphor-icons/react';
import { type ReactNode, useState } from 'react';
import { ClientMessageDialog } from '../../../../../../components/client-message-dialog';
import { useFirm } from '../../../../../../components/firm-context';
import { LeadMessageDialog } from '../../../leads/_components/lead-message-dialog';
import { formValues } from '../../_components/form-words';
import { InfoCard } from './detail-cards';
import { useDetail } from './detail-frame';
import { OutstandingList, useOutstanding } from './outstanding-list';
import { isOpenForm, ReminderDialog } from './reminder-dialog';

const SENT_IN: readonly string[] = ['SUBMITTED', 'UNDER_REVIEW', 'COMPLETED'];

type Kind = 'REMINDER' | 'MISSING' | 'RECEIPT';

function Row({
  title,
  text,
  action,
  disabled,
  onClick,
  children,
}: {
  title: string;
  text: string;
  action: string;
  disabled: boolean;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <li className="flex flex-col gap-2 border-t border-divider py-3 first:border-t-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-heading">{title}</p>
          <p className="text-sm text-muted">{text}</p>
        </div>
        <Button variant="secondary" disabled={disabled} onClick={onClick}>
          {action}
        </Button>
      </div>
      {children}
    </li>
  );
}

/**
 * Templates Review 3 M05: the messages about one form, each on its own: the reminder to finish
 * it, a request for what is missing and a receipt. The invite is the form's own send. A client's
 * request and receipt go to their portal conversation, a lead's by email; nothing goes on its own.
 */
export function FormMessages() {
  const { record, responses, notify } = useDetail();
  const { role } = useFirm();
  const outstanding = useOutstanding();
  // What the client said they do not have is shown to staff, never asked for again.
  const needed = outstanding.filter((item) => !item.notAvailable);
  const [open, setOpen] = useState<Kind>();
  if (!record) return null;
  const { recipient } = record;
  const lead = recipient.kind === 'LEAD';
  const may = lead || (!!role && roleCan(role, 'MESSAGES', 'CREATE'));
  const received = SENT_IN.includes(record.status);
  const missing = open === 'MISSING';
  const close = () => setOpen(undefined);
  return (
    <InfoCard icon={ChatCircle} title="Send a Message" edit={false} testId="form-messages">
      <ul>
        <Row
          title="Resume Reminder"
          text={
            isOpenForm(record)
              ? 'Ask them to come back and finish the form, with its link.'
              : 'Only for a form that is still open.'
          }
          action="Send Reminder"
          disabled={!isOpenForm(record)}
          onClick={() => setOpen('REMINDER')}
        />
        <Row
          title="Missing Information"
          text={
            received
              ? 'Ask for what the submitted form still needs.'
              : 'Once the form is submitted. Until then, send a reminder.'
          }
          action="Request Information"
          disabled={!received || !may}
          onClick={() => setOpen('MISSING')}
        >
          {received && outstanding.length > 0 ? <OutstandingList items={outstanding} /> : null}
        </Row>
        <Row
          title="Receipt"
          text={
            received
              ? 'Tell them you have the form, and what happens next.'
              : 'Once the form is submitted.'
          }
          action="Send Receipt"
          disabled={!received || !may}
          onClick={() => setOpen('RECEIPT')}
        />
      </ul>
      {open === 'REMINDER' ? (
        <ReminderDialog record={record} onClose={close} notify={notify} />
      ) : null}
      {open && open !== 'REMINDER' && lead ? (
        <LeadMessageDialog
          open
          recipients={[
            {
              id: recipient.id,
              name: recipient.name,
              email: recipient.email ?? '',
              phone: recipient.phone,
            },
          ]}
          channel="EMAIL"
          onClose={close}
        />
      ) : null}
      {open && open !== 'REMINDER' && !lead ? (
        <ClientMessageDialog
          client={{ id: recipient.id, displayName: recipient.name }}
          about={record.form.name}
          kind={missing ? ['EMAIL', 'DOCUMENT_REQUEST'] : ['EMAIL', 'PORTAL_MESSAGE']}
          testId={missing ? 'form-missing' : 'form-receipt'}
          title={missing ? 'Request Missing Information' : 'Send a Receipt'}
          subject={
            missing
              ? `More information for your ${record.form.name}`
              : `We received your ${record.form.name}`
          }
          target={missing ? 'Form Missing Information' : 'Form Receipt'}
          engagementId={responses?.engagement?.id}
          values={formValues({ dueOn: record.dueOn, emailed: false })}
          onSent={() => {
            close();
            notify(missing ? 'Request sent.' : 'Receipt sent.');
          }}
          onClose={close}
        >
          {missing && needed.length > 0
            ? (add) => (
                <Button
                  variant="secondary"
                  className="self-start"
                  onClick={() =>
                    add(['Still needed:', ...needed.map((item) => `• ${item.label}`)].join('\n'))
                  }
                >
                  Add What Is Still Needed
                </Button>
              )
            : undefined}
        </ClientMessageDialog>
      ) : null}
    </InfoCard>
  );
}
