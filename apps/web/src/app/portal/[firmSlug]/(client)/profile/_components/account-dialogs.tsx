'use client';

import { type MyProfile, RequestEmailChangeRequest } from '@firmivra/types';
import { Button, Input, Modal } from '@firmivra/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useMe } from '../../../../../../components/signed-in';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation } from '../../../../../../lib/query';

const secondaryClass = 'border-firm-primary text-firm-text hover:bg-folder-surface';

/**
 * Client Portal Review 3 R15: Change Sign-in Email. Step 1 sends a 6-digit code to the new
 * address; step 2 checks it and the sign-in email changes everywhere at once. The old address
 * gets a notice with the new one masked.
 */
export function EmailChangeDialog({
  slug,
  current,
  open,
  onClose,
}: {
  slug: string;
  current: string;
  open: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [invalid, setInvalid] = useState<string | null>(null);
  const send = useApiMutation((to: string) =>
    api.myProfile(slug).requestEmailChange({ email: to }),
  );
  const verify = useApiMutation((body: { email: string; code: string }) =>
    api.myProfile(slug).verifyEmailChange(body),
  );
  const close = () => {
    setEmail('');
    setSentTo(null);
    setCode('');
    setInvalid(null);
    send.reset();
    verify.reset();
    onClose();
  };
  const sendCode = (to: string) => {
    const parsed = RequestEmailChangeRequest.safeParse({ email: to });
    if (!parsed.success) {
      setInvalid('Enter a valid email address.');
      return;
    }
    setInvalid(null);
    send.mutate(parsed.data.email, { onSuccess: () => setSentTo(parsed.data.email) });
  };
  const confirm = () => {
    if (!sentTo) return;
    if (!/^\d{6}$/.test(code.trim())) {
      setInvalid('Enter the 6-digit code.');
      return;
    }
    setInvalid(null);
    verify.mutate(
      { email: sentTo, code: code.trim() },
      {
        onSuccess: (profile: MyProfile) => queryClient.setQueryData(['my-profile', slug], profile),
      },
    );
  };
  const error = send.error ?? verify.error;
  return (
    <Modal open={open} title="Change Sign-in Email" onClose={close}>
      <div className="grid max-w-modal gap-4" data-testid="email-change-dialog">
        {verify.isSuccess ? (
          <>
            <p role="status" className="text-text">
              Your sign-in email is now {sentTo}. Use it the next time you sign in. We told your old
              address about the change.
            </p>
            <Button variant="dark" className="justify-self-start" onClick={close}>
              Close
            </Button>
          </>
        ) : sentTo ? (
          <form
            noValidate
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              confirm();
            }}
          >
            <p className="text-sm text-text">
              We sent a 6-digit code to <span className="font-medium break-all">{sentTo}</span>.
              Enter it to finish. Your sign-in email stays {current} until you do.
            </p>
            <Input
              label="Verification code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              error={invalid ?? undefined}
              onChange={(e) => setCode(e.target.value)}
            />
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {errorMessage(error)}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="dark" disabled={verify.isPending}>
                {verify.isPending ? 'Checking…' : 'Confirm New Email'}
              </Button>
              <Button
                variant="secondary"
                className={secondaryClass}
                disabled={send.isPending}
                onClick={() => sendCode(sentTo)}
              >
                Send a New Code
              </Button>
            </div>
          </form>
        ) : (
          <form
            noValidate
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              sendCode(email);
            }}
          >
            <p className="text-sm text-text">
              Your sign-in email is <span className="font-medium break-all">{current}</span>. We
              will send a code to the new address to make sure it is yours.
            </p>
            <Input
              label="New email address"
              type="email"
              autoComplete="email"
              value={email}
              error={invalid ?? undefined}
              onChange={(e) => setEmail(e.target.value)}
            />
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {errorMessage(error)}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="dark" disabled={send.isPending}>
                {send.isPending ? 'Sending…' : 'Send Code'}
              </Button>
              <Button variant="secondary" className={secondaryClass} onClick={close}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}

/**
 * Client Portal Review 3 R15: Cancel My Client Portal Account. Says what happens before it does
 * it; on success the login is turned off on the server and the client is signed out.
 */
export function CancelPortalDialog({
  slug,
  open,
  onClose,
}: {
  slug: string;
  open: boolean;
  onClose: () => void;
}) {
  const { signOut } = useMe();
  const cancel = useApiMutation(() => api.myProfile(slug).cancelPortal());
  const close = () => {
    cancel.reset();
    onClose();
  };
  return (
    <Modal open={open} title="Cancel My Client Portal Account?" onClose={close}>
      <div className="grid max-w-modal gap-4 text-text" data-testid="cancel-portal-dialog">
        <ul className="grid list-disc gap-1 pl-5 text-sm">
          <li>You will be signed out, and you can&apos;t sign in to this portal afterwards.</li>
          <li>Your records are kept. Nothing is deleted.</li>
          <li>
            Your services and subscriptions are <strong>not</strong> cancelled. To cancel them,
            contact your firm.
          </li>
          <li>Your firm can turn your client portal account back on.</li>
        </ul>
        {cancel.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(cancel.error)}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="danger"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate(undefined, { onSuccess: () => void signOut() })}
          >
            {cancel.isPending ? 'Turning off…' : 'Yes, Cancel My Portal Account'}
          </Button>
          <Button variant="secondary" className={secondaryClass} onClick={close}>
            Keep My Account
          </Button>
        </div>
      </div>
    </Modal>
  );
}
