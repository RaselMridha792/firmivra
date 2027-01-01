'use client';

import { type AssignedFormRecord, INTAKE_MESSAGE_MAX } from '@firmivra/types';
import { Button, Modal } from '@firmivra/ui';
import { EXISTING_CLIENT, useActionEmail } from '../../../../../../components/action-email';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { nudgeNotice } from '../../../../../../lib/intake-delivery';
import { useApiMutation } from '../../../../../../lib/query';
import { formValues } from '../../_components/form-words';
import { DETAIL_KEY } from './detail-shared';

const OPEN: readonly string[] = ['SENT', 'IN_PROGRESS', 'NEEDS_CORRECTION'];
export const isOpenForm = (r: AssignedFormRecord | undefined) => !!r && OPEN.includes(r.status);

/**
 * Templates Review 3 M05: Send Follow-Up, the reminder to finish an open form. The form's own
 * words go again, or a reminder worded from one of the firm's Email templates; the form's secure
 * link is added either way.
 */
export function ReminderDialog({
  record,
  onClose,
  notify,
}: {
  record: AssignedFormRecord;
  onClose: () => void;
  notify: (text: string, tone?: 'success' | 'error') => void;
}) {
  const { recipient } = record;
  const email = useActionEmail({
    context: recipient.kind === 'LEAD' ? { leadId: recipient.id } : { clientId: recipient.id },
    target: 'Form Reminder',
    audience:
      recipient.kind === 'LEAD'
        ? 'This goes to a lead who has not finished their form. Choose a reminder.'
        : EXISTING_CLIENT,
    adds: 'The form’s link is added.',
    values: formValues({ dueOn: record.dueOn, emailed: true }),
    maxLength: INTAKE_MESSAGE_MAX,
  });
  const remind = useApiMutation(
    () => api.intakeForms.remind(record.id, email.message ? { message: email.message } : {}),
    { invalidate: DETAIL_KEY as unknown as string[] },
  );
  return (
    <Modal
      open
      title="Send Follow-Up"
      subtitle={`Remind ${recipient.name} to finish ${record.form.name}. What they saved is kept.`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={remind.isPending || email.blocked}
            onClick={() =>
              remind.mutate(undefined, {
                // 19b: the true result (sent, retrying, or not delivered and why).
                onSuccess: (sent) => {
                  const done = nudgeNotice(sent, 'Follow-up sent.');
                  notify(done.message, done.tone);
                  onClose();
                },
                onError: (error) => {
                  notify(errorMessage(error), 'error');
                  onClose();
                },
              })
            }
          >
            {remind.isPending ? 'Sending…' : 'Send Reminder'}
          </Button>
        </>
      }
    >
      {email.section}
    </Modal>
  );
}
