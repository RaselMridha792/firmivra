'use client';

import {
  STAFF_INVITATION_STATE_LABELS,
  type StaffActionResult,
  staffInvitationState,
  type TeamMemberStatus,
} from '@firmivra/types';
import { Button, Modal } from '@firmivra/ui';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation } from '../../../../../lib/query';
import { MEMBER_ERRORS } from '../[id]/_components/staff-parts';

/** What the invitation screens need of a member (a directory row or a profile). */
export interface InviteTarget {
  id: string;
  name: string;
  email: string;
  status: TeamMemberStatus;
  invite?: { sentAt: string | null } | null;
}

/**
 * Staff Review 3, R01: "Invitation not sent", "Invitation sent" or "Active", the same words on
 * the directory, the profile and the results; `fallback` is the status's own word otherwise.
 */
export function invitationLabel(member: Pick<InviteTarget, 'status' | 'invite'>, fallback: string) {
  const state = staffInvitationState(member);
  return state ? STAFF_INVITATION_STATE_LABELS[state] : fallback;
}

/** "Send Invitation" until an email went out; after that the control's own resend wording. */
export const inviteActionLabel = (
  member: Pick<InviteTarget, 'status' | 'invite'>,
  resend = 'Resend Invitation',
) => (staffInvitationState(member) === 'NOT_SENT' ? 'Send Invitation' : resend);

/** Who the invitation goes to, shown before anything is sent. */
export function RecipientCheck({ name, email }: { name: string; email: string }) {
  return (
    <dl
      data-testid="invite-recipient"
      className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-lg border border-divider bg-subtle p-3 text-sm"
    >
      <dt className="font-semibold text-heading">Name</dt>
      <dd className="min-w-0 break-words text-text">{name.trim() || '—'}</dd>
      <dt className="font-semibold text-heading">Email</dt>
      <dd className="min-w-0 break-all text-text">{email}</dd>
    </dl>
  );
}

/**
 * Send Invitation asks first: the recipient's name and email are shown, and the email goes out
 * only after Confirm. The confirmed address travels with the request, and the API refuses to send
 * when the record's address is another one.
 */
export function SendInvitationModal({
  member,
  onClose,
  onDone,
}: {
  member: InviteTarget;
  onClose: () => void;
  onDone: (message: string, result: StaffActionResult) => void;
}) {
  const again = staffInvitationState(member) === 'SENT';
  const send = useApiMutation(
    () => api.staff.sendInvite(member.id, { confirmEmail: member.email }),
    { invalidate: ['staff'] },
  );
  return (
    <Modal open title={again ? 'Resend Invitation' : 'Send Invitation'} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text">
          Check who this invitation goes to. The email holds a secure, time-limited link to set a
          password; nothing is sent until you confirm.
          {again ? ' The earlier link stops working.' : ''}
        </p>
        <RecipientCheck name={member.name} email={member.email} />
        {send.error ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(send.error, {
              ...MEMBER_ERRORS,
              VALIDATION_FAILED:
                'The email on this record changed. Close this, reload the page and check the recipient again.',
            })}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={send.isPending}
            onClick={() =>
              send.mutate(undefined, {
                onSuccess: (r) => onDone(`The invitation was emailed to ${member.email}.`, r),
              })
            }
          >
            Confirm &amp; Send Invitation
          </Button>
        </div>
      </div>
    </Modal>
  );
}
