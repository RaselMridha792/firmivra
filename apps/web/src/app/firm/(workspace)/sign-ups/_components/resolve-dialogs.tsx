'use client';

import {
  type AccountType,
  type ClientSignUpDetail,
  type RecordSignUpChecksRequest,
  type SignUpCandidate,
} from '@firmivra/types';
import { Button, Modal, Select } from '@firmivra/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation } from '../../../../../lib/query';
import { CLIENTS } from '../../clients/_components/client-parts';
import { TextArea } from '../../../setup/_components/fields';
import { RecordTabLink } from './match-compare';
import { ACCOUNT_TYPE_CHOICES, matchedOnText, SIGN_UP_ERRORS, SIGN_UPS } from './sign-up-parts';

type Checks = Omit<RecordSignUpChecksRequest, 'candidateClientId'>;

const CONTACTS = [
  { value: 'CLIENT_PHONE', label: 'The phone number on the client record' },
  { value: 'CLIENT_EMAIL', label: 'The email on the client record' },
  { value: 'CLIENT_CONTACT', label: 'Another contact on the client record' },
];
const SCOPES = [
  { value: '', label: 'No permission given' },
  { value: 'RESTORE_ACCESS', label: 'Restore access to their existing login' },
  { value: 'LINK_RECORD', label: 'Link this sign-up to the record' },
  { value: 'BOTH', label: 'Either of the two' },
];

/** A key per opened dialog, so a retry after a lost answer returns the first outcome. */
function useKey() {
  const ref = useRef<string | null>(null);
  return {
    get: () => (ref.current ??= crypto.randomUUID()),
    clear: () => {
      ref.current = null;
    },
  };
}

/**
 * Record Checks (Octavia's D2): the call to a contact already on the client record (never the
 * sign-up's own), the identity result and the client's permission with its scope. They count for
 * 24 hours; the API checks them again before Restore Access or Link Existing Record.
 */
export function ChecksDialog({
  request,
  candidate,
  onClose,
}: {
  request: ClientSignUpDetail;
  candidate: SignUpCandidate | null;
  onClose: () => void;
}) {
  const [checks, setChecks] = useState<Partial<Checks>>({ permissionScope: null });
  const record = useApiMutation(
    (body: RecordSignUpChecksRequest) =>
      api.clientSignUps.recordChecks(request.clientAccountId, body),
    { invalidate: SIGN_UPS },
  );
  const close = () => {
    record.reset();
    setChecks({ permissionScope: null });
    onClose();
  };
  const ready = !!checks.contactRef && !!checks.callOutcome && !!checks.identityResult;
  return (
    <Modal
      open={candidate !== null}
      title="Record the checks"
      {...(candidate ? { subtitle: `${candidate.clientNumber} · ${candidate.displayName}` } : {})}
      onClose={close}
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!candidate || !ready) return;
          record.mutate(
            {
              candidateClientId: candidate.clientId,
              contactRef: checks.contactRef!,
              callOutcome: checks.callOutcome!,
              identityResult: checks.identityResult!,
              permissionScope: checks.permissionScope ?? null,
              version: request.version,
              idempotencyKey: crypto.randomUUID(),
            },
            { onSuccess: close },
          );
        }}
      >
        <p className="text-sm text-muted">
          Call a contact already on the client record, never one from this sign-up. Record what
          happened; the evidence itself stays out of Firmivra.
        </p>
        {/* R23: the record's contacts in a new tab; the choices made here stay. */}
        {candidate ? <RecordTabLink candidate={candidate} /> : null}
        <Select
          label="Who you called"
          value={checks.contactRef ?? ''}
          onChange={(e) =>
            setChecks({
              ...checks,
              contactRef: (e.target.value || undefined) as Checks['contactRef'],
            })
          }
          options={[{ value: '', label: 'Choose the contact' }, ...CONTACTS]}
        />
        <Select
          label="The call"
          value={checks.callOutcome ?? ''}
          onChange={(e) =>
            setChecks({
              ...checks,
              callOutcome: (e.target.value || undefined) as Checks['callOutcome'],
            })
          }
          options={[
            { value: '', label: 'Choose the result' },
            { value: 'REACHED', label: 'Reached the client' },
            { value: 'NOT_REACHED', label: 'Could not reach them' },
          ]}
        />
        <Select
          label="Identity"
          value={checks.identityResult ?? ''}
          onChange={(e) =>
            setChecks({
              ...checks,
              identityResult: (e.target.value || undefined) as Checks['identityResult'],
            })
          }
          options={[
            { value: '', label: 'Choose the result' },
            { value: 'VERIFIED', label: 'Identity verified' },
            { value: 'NOT_VERIFIED', label: 'Not verified' },
          ]}
        />
        <Select
          label="The client's permission"
          value={checks.permissionScope ?? ''}
          onChange={(e) =>
            setChecks({
              ...checks,
              permissionScope: (e.target.value || null) as Checks['permissionScope'],
            })
          }
          options={SCOPES}
        />
        {record.error ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(record.error, SIGN_UP_ERRORS)}
          </p>
        ) : null}
        <div className="flex justify-end gap-3">
          <Button type="button" variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={!ready || record.isPending}>
            Record Checks
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Restore Access or Link Existing Record, confirmed: what happens, said plainly. The version and
 * the key make it safe to retry; the API checks the three checks again.
 */
export function ResolveDialog({
  request,
  action,
  onClose,
  onDone,
}: {
  request: ClientSignUpDetail;
  action: { kind: 'RESTORE_ACCESS' | 'LINK'; candidate: SignUpCandidate } | null;
  onClose: () => void;
  onDone: (text: string, clientId?: string) => void;
}) {
  const key = useKey();
  const resolve = useApiMutation(
    async (a: { kind: 'RESTORE_ACCESS' | 'LINK'; candidateClientId: string }) => {
      const body = {
        candidateClientId: a.candidateClientId,
        version: request.version,
        idempotencyKey: key.get(),
      };
      const done =
        a.kind === 'LINK'
          ? await api.clientSignUps.link(request.clientAccountId, body)
          : await api.clientSignUps.restoreAccess(request.clientAccountId, body);
      key.clear();
      return done;
    },
    { invalidate: SIGN_UPS },
  );
  const close = () => {
    resolve.reset();
    key.clear();
    onClose();
  };
  const c = action?.candidate;
  const link = action?.kind === 'LINK';
  return (
    <Modal
      open={action !== null}
      title={link ? 'Link Existing Record' : 'Restore Access'}
      {...(c ? { subtitle: `${c.clientNumber} · ${c.displayName}` } : {})}
      onClose={close}
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text">
          {link
            ? `${request.name}'s login joins this client record. Its Client ID and contacts stay as they are, and ${request.name} is emailed that the portal is ready.`
            : `${request.name} already has a login on this client record. This request closes, no new client is made, and that login gets the portal's password recovery email at the contact on file.`}
        </p>
        {resolve.error ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(resolve.error, SIGN_UP_ERRORS)}
          </p>
        ) : null}
        <div className="flex justify-end gap-3">
          <Button type="button" variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button
            disabled={resolve.isPending || !action}
            onClick={() =>
              action &&
              resolve.mutate(
                { kind: action.kind, candidateClientId: action.candidate.clientId },
                {
                  onSuccess: (done) => {
                    resolve.reset();
                    onDone(
                      link
                        ? `${request.name} is linked to ${action.candidate.clientNumber} and can now use your client portal.`
                        : `${request.name}'s existing login was sent a recovery email. This request is closed.`,
                      done.clientId,
                    );
                  },
                },
              )
            }
          >
            {link ? 'Link Existing Record' : 'Restore Access'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Not a Match (Owner and Admin): the phone and (R04) business contact matches are not this person,
 * with a short reason.
 */
export function NotAMatchDialog({
  request,
  open,
  onClose,
  onDone,
}: {
  request: ClientSignUpDetail;
  open: boolean;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const key = useKey();
  const [reason, setReason] = useState('');
  const resolve = useApiMutation(
    async (why: string) => {
      const done = await api.clientSignUps.notAMatch(request.clientAccountId, {
        reason: why,
        version: request.version,
        idempotencyKey: key.get(),
      });
      key.clear();
      return done;
    },
    { invalidate: SIGN_UPS },
  );
  const close = () => {
    resolve.reset();
    key.clear();
    setReason('');
    onClose();
  };
  return (
    <Modal open={open} title="Not a Match" onClose={close}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!reason.trim()) return;
          resolve.mutate(reason.trim(), {
            onSuccess: () => {
              setReason('');
              resolve.reset();
              onDone(
                `The matching records are marked as not ${request.name}. Approve checks for matches again.`,
              );
            },
          });
        }}
      >
        <p className="text-sm text-text">
          These records share a phone number or a business contact with {request.name} but are not
          this person. Each is recorded with your name, the time and the reason, and stops holding
          this request back.
        </p>
        <RecordLinks request={request} />
        <TextArea
          label="Why they are not this person"
          rows={3}
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        {resolve.error ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(resolve.error, SIGN_UP_ERRORS)}
          </p>
        ) : null}
        <div className="flex justify-end gap-3">
          <Button type="button" variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={!reason.trim() || resolve.isPending}>
            Not a Match
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * R04, Override Match (Owner and Admin): the sign-up gets its own client record although it shares
 * a phone number or a business contact with another. The reason and what was checked are kept with
 * the member's name and the time.
 */
export function OverrideMatchDialog({
  request,
  open,
  onClose,
  onDone,
}: {
  request: ClientSignUpDetail;
  open: boolean;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const key = useKey();
  const [reason, setReason] = useState('');
  const [evidence, setEvidence] = useState('');
  const override = useApiMutation(
    async (words: { reason: string; evidence: string }) => {
      const done = await api.clientSignUps.overrideMatch(request.clientAccountId, {
        ...words,
        version: request.version,
        idempotencyKey: key.get(),
      });
      key.clear();
      return done;
    },
    { invalidate: SIGN_UPS },
  );
  const reset = () => {
    override.reset();
    key.clear();
    setReason('');
    setEvidence('');
  };
  const close = () => {
    reset();
    onClose();
  };
  const ready = !!reason.trim() && !!evidence.trim();
  return (
    <Modal open={open} title="Override Match" onClose={close}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          override.mutate(
            { reason: reason.trim(), evidence: evidence.trim() },
            {
              onSuccess: () => {
                reset();
                onDone(
                  `The possible match for ${request.name} is overridden. You can now approve the request.`,
                );
              },
            },
          );
        }}
      >
        <p className="text-sm text-text">
          {request.name} gets a client record of their own, even though it shares a phone number or
          a business contact with a record you have. Your name, the time, the reason and what you
          checked are kept in the activity. Nothing is approved yet.
        </p>
        <RecordLinks request={request} />
        <TextArea
          label="Reason for the override"
          rows={3}
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <TextArea
          label="What you checked"
          rows={3}
          maxLength={500}
          value={evidence}
          onChange={(e) => setEvidence(e.target.value)}
        />
        <p className="text-xs text-muted">
          Describe the evidence in words. Leave out ID, SSN, EIN and bank numbers.
        </p>
        {override.error ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(override.error, SIGN_UP_ERRORS)}
          </p>
        ) : null}
        <div className="flex justify-end gap-3">
          <Button type="button" variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={!ready || override.isPending}>
            Override Match
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** R23: the open matching records, each one click from a new tab; the dialog keeps its words. */
function RecordLinks({ request }: { request: ClientSignUpDetail }) {
  const open = request.candidates.filter((c) => c.resolution === 'OPEN');
  if (!open.length) return null;
  return (
    <ul className="flex flex-col" aria-label="The matching records">
      {open.map((c) => (
        <li key={c.clientId}>
          <RecordTabLink candidate={c} />
        </li>
      ))}
    </ul>
  );
}

/** Keep Pending: nothing changes; an optional note for the firm goes in the activity. */
export function KeepPendingDialog({
  request,
  open,
  onClose,
  onDone,
}: {
  request: ClientSignUpDetail;
  open: boolean;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const key = useKey();
  const [note, setNote] = useState('');
  const keep = useApiMutation(
    async (text: string) => {
      const done = await api.clientSignUps.keepPending(request.clientAccountId, {
        ...(text ? { note: text } : {}),
        idempotencyKey: key.get(),
      });
      key.clear();
      return done;
    },
    { invalidate: SIGN_UPS },
  );
  const close = () => {
    keep.reset();
    key.clear();
    setNote('');
    onClose();
  };
  return (
    <Modal open={open} title="Keep Pending" onClose={close}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          keep.mutate(note.trim(), {
            onSuccess: () => {
              setNote('');
              keep.reset();
              onDone(`${request.name}'s request stays waiting for approval. Nothing was changed.`);
            },
          });
        }}
      >
        <TextArea
          label="Note for your firm (optional)"
          rows={3}
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        {keep.error ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(keep.error, SIGN_UP_ERRORS)}
          </p>
        ) : null}
        <div className="flex justify-end gap-3">
          <Button type="button" variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={keep.isPending}>
            Keep Pending
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Clients Review 3 R02, Approve as Separate Account (Owner and Admin): the open phone and business
 * contact matches are a different person, so in one step they are marked Not a Match with the
 * reason, and the request is approved as a new client. Nothing is merged; an email match never
 * offers this. Each record shows the field it matched on, with a link to it.
 */
export function ApproveSeparateDialog({
  request,
  open,
  onClose,
  onDone,
}: {
  request: ClientSignUpDetail;
  open: boolean;
  onClose: () => void;
  onDone: (text: string, clientId: string) => void;
}) {
  const key = useKey();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  // As Approve (R04): a sign-up unsure of its account type has it confirmed first.
  const [accountType, setAccountType] = useState<AccountType | ''>('');
  const unsure = request.classificationReview;
  const matches = request.candidates.filter((c) => c.resolution === 'OPEN');
  const approve = useApiMutation(
    async (why: string) => {
      const done = await api.clientSignUps.approve(request.clientAccountId, {
        separateReason: why,
        ...(unsure && accountType ? { accountType } : {}),
        version: request.version,
        idempotencyKey: key.get(),
      });
      key.clear();
      return done;
    },
    { invalidate: SIGN_UPS },
  );
  const close = () => {
    approve.reset();
    key.clear();
    setReason('');
    setAccountType('');
    onClose();
  };
  return (
    <Modal open={open} title="Approve as Separate Account" onClose={close}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!reason.trim() || (unsure && !accountType)) return;
          approve.mutate(reason.trim(), {
            onSuccess: (done) => {
              void queryClient.invalidateQueries({ queryKey: CLIENTS });
              setReason('');
              approve.reset();
              onDone(
                `${request.name} is approved as a new client. Nothing was merged.`,
                done.clientId,
              );
            },
          });
        }}
      >
        <p className="text-sm text-text">
          {request.name} ({request.email}) gets a new client record and their portal opens. These
          records stay as they are, each marked not this person with your name, the time and the
          reason:
        </p>
        <ul className="flex flex-col gap-1 text-sm" data-testid="separate-candidates">
          {matches.map((c) => (
            <li key={c.clientId}>
              <span className="font-medium text-heading">
                {c.clientNumber} · {c.displayName}
              </span>{' '}
              <span className="text-muted">matched on {matchedOnText(c.matchedOn)}</span>
              <RecordTabLink candidate={c} />
            </li>
          ))}
        </ul>
        <TextArea
          label="Why this is a different person"
          rows={3}
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        {unsure ? (
          <Select
            label="Account type for the client record"
            value={accountType}
            onChange={(e) => {
              // Another choice is another request, so it needs its own key.
              key.clear();
              setAccountType(e.target.value as AccountType | '');
            }}
            options={[{ value: '', label: 'Choose the account type' }, ...ACCOUNT_TYPE_CHOICES]}
          />
        ) : null}
        {approve.error ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(approve.error, SIGN_UP_ERRORS)}
          </p>
        ) : null}
        <div className="flex justify-end gap-3">
          <Button type="button" variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={!reason.trim() || (unsure && !accountType) || approve.isPending}
          >
            {approve.isPending ? 'Approving…' : 'Approve as Separate Account'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
