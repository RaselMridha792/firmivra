'use client';

import {
  type AccountType,
  ApiRequestError,
  type ApproveSignUpResponse,
  type ClientSignUp,
} from '@firmivra/types';
import { Button, Modal, Select } from '@firmivra/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { NEW_SIGN_UP, useActionEmail } from '../../../../../components/action-email';
import { useFirm } from '../../../../../components/firm-context';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation } from '../../../../../lib/query';
import { CLIENTS } from '../../clients/_components/client-parts';
import { ACCOUNT_TYPE_CHOICES, SIGN_UP_ERRORS, SIGN_UPS } from './sign-up-parts';

/**
 * Approve's confirmation (Octavia's spec, section 3): the applicant, the firm and what happens,
 * before anything changes. Cancel and Escape change nothing. R04: when the applicant wasn't sure
 * of the account type, the member chooses it here first.
 */
export function ApproveDialog({
  signUp,
  onClose,
  onDone,
}: {
  signUp: ClientSignUp | null;
  onClose: () => void;
  onDone: (done: ApproveSignUpResponse) => void;
}) {
  const { firm } = useFirm();
  const queryClient = useQueryClient();
  // One key while the dialog is open: a retry after a lost answer returns the first outcome.
  const keyRef = useRef<string | null>(null);
  const [accountType, setAccountType] = useState<AccountType | ''>('');
  const unsure = signUp?.classificationReview === true;
  // Templates Review 3 M02: the welcome email in the firm's own words.
  const email = useActionEmail({
    context: signUp ? { signUpId: signUp.clientAccountId } : null,
    target: 'Approve',
    audience: NEW_SIGN_UP,
    adds: 'A Sign in button is added under it.',
  });
  // Another choice is another request, so it needs its own key.
  const sent = useRef<string>('');
  const approve = useApiMutation(
    (s: ClientSignUp) => {
      const words = JSON.stringify(email.message ?? null);
      if (words !== sent.current) keyRef.current = null;
      sent.current = words;
      return api.clientSignUps.approve(s.clientAccountId, {
        ...(email.message ? { message: email.message } : {}),
        ...(s.classificationReview && accountType ? { accountType } : {}),
        version: s.version,
        idempotencyKey: (keyRef.current ??= crypto.randomUUID()),
      });
    },
    { invalidate: SIGN_UPS },
  );
  const close = () => {
    approve.reset();
    keyRef.current = null;
    setAccountType('');
    email.reset();
    onClose();
  };
  return (
    <Modal open={signUp !== null} title={`Approve ${signUp?.name ?? ''}?`} onClose={close}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text">
          {firm.name} gets a new client record for {signUp?.name} ({signUp?.email}), and their
          client portal opens. We email them that it&apos;s ready. Approving enrolls them in no
          service and sends no invoice.
        </p>
        {unsure ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-text">
              {signUp?.name} was not sure which account type fits. Confirm it before you approve.
            </p>
            <Select
              label="Account type for the client record"
              value={accountType}
              onChange={(e) => {
                // Another choice is another request, so it needs its own key.
                keyRef.current = null;
                setAccountType(e.target.value as AccountType | '');
              }}
              options={[{ value: '', label: 'Choose the account type' }, ...ACCOUNT_TYPE_CHOICES]}
            />
          </div>
        ) : null}
        {email.section}
        {approve.error ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(approve.error, SIGN_UP_ERRORS)}
            {approve.error instanceof ApiRequestError
              ? ''
              : ' If it went through, Approve again shows the result and approves nothing twice.'}
          </p>
        ) : null}
        <div className="flex justify-end gap-3">
          <Button type="button" variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={approve.isPending || !signUp || (unsure && !accountType) || email.blocked}
            onClick={() =>
              signUp &&
              approve.mutate(signUp, {
                onSuccess: (done) => {
                  void queryClient.invalidateQueries({ queryKey: CLIENTS });
                  approve.reset();
                  keyRef.current = null;
                  setAccountType('');
                  email.reset();
                  onDone(done);
                },
                // Someone else decided, or a match appeared: reload what the server says now.
                onError: () => void queryClient.invalidateQueries({ queryKey: SIGN_UPS }),
              })
            }
          >
            {approve.isPending ? 'Approving…' : 'Approve'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
