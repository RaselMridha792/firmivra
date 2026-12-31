'use client';

import {
  ApiRequestError,
  type ClientSignUpDetail,
  type SignUpCandidate,
  type SignUpChecks,
} from '@firmivra/types';
import { Avatar, Badge, Button, Checkbox, Skeleton } from '@firmivra/ui';
import { ArrowSquareOut, CheckCircle, Prohibit, Warning, X } from '@phosphor-icons/react';
import Link from 'next/link';
import { OriginLink } from '../../../../../components/origin-link';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { ACCOUNT_TYPES, formatPhone } from '../../clients/_components/client-parts';
import { ApproveDialog } from './approve-dialog';
import { DeclineDialog } from './decline-dialog';
import { MatchComparison } from './match-compare';
import {
  ApproveSeparateDialog,
  ChecksDialog,
  KeepPendingDialog,
  NotAMatchDialog,
  OverrideMatchDialog,
  ResolveDialog,
} from './resolve-dialogs';
import {
  dayText,
  EIN_ANSWER,
  EVENT_TEXT,
  matchedOnText,
  momentText,
  nextStepText,
  RESOLUTION_TEXT,
  SIGN_UP_ERRORS,
  SIGN_UPS,
  stillOpen,
} from './sign-up-parts';

export type Notice = { ok: boolean; text: string; clientId?: string };

/** One request, shared by the panel and the activity list (one fetch, one audit entry). */
export function useSignUp(id: string) {
  return useApiQuery([...SIGN_UPS, 'detail', id], () =>
    id ? api.clientSignUps.get(id) : Promise.resolve(null),
  );
}

const STATUS_BADGE = {
  PENDING_APPROVAL: { tone: 'warning', text: 'Pending' },
  APPROVED: { tone: 'success', text: 'Approved' },
  DECLINED: { tone: 'danger', text: 'Declined' },
} as const;

/** The three checks a potential match needs before access is restored or a record linked. */
const CHECKS: { label: string; done: (c: SignUpChecks) => boolean }[] = [
  { label: 'Call the contact already on file', done: (c) => c.callOutcome === 'REACHED' },
  { label: "Verify the client's identity", done: (c) => c.identityResult === 'VERIFIED' },
  { label: "Record the client's permission", done: (c) => c.permissionScope !== null },
];

const card = 'min-w-0 rounded-xl border border-divider bg-surface p-5';

/**
 * The open request (the design's right-hand panel, staff only): who applied and when, the match
 * check, and the decision. A potential match keeps Approve off and shows the existing record
 * and the checks Restore Access and Link Existing Record need. A decided request shows its
 * decision instead of action buttons.
 */
export function RequestPanel({
  id,
  onClose,
  onNotice,
}: {
  id: string;
  onClose: () => void;
  onNotice: (notice: Notice) => void;
}) {
  const detail = useSignUp(id);
  const [deciding, setDeciding] = useState<'approve' | 'decline' | null>(null);

  if (!id) {
    return (
      <aside aria-labelledby="su-panel" className={card} data-testid="sign-up-panel">
        <PanelTitle title="Review a request" />
        <p className="mt-3 text-sm text-muted">
          Select a request to see the applicant, the match check and the decision.
        </p>
      </aside>
    );
  }
  if (detail.isPending) {
    return (
      <aside aria-busy="true" aria-label="Loading the request" className={card}>
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="mt-4 h-14 w-full" />
        <Skeleton className="mt-4 h-24 w-full" />
      </aside>
    );
  }
  if (detail.isError || !detail.data) {
    const gone = detail.error instanceof ApiRequestError && detail.error.code === 'NOT_FOUND';
    return (
      <aside aria-labelledby="su-panel" className={card} data-testid="sign-up-panel">
        <PanelTitle title="Review a request" onClose={onClose} />
        <p role="alert" className="mt-3 text-sm text-danger">
          {gone ? SIGN_UP_ERRORS['NOT_FOUND'] : errorMessage(detail.error, SIGN_UP_ERRORS)}
        </p>
        {gone ? null : (
          <Button variant="secondary" className="mt-3" onClick={() => void detail.refetch()}>
            Try again
          </Button>
        )}
      </aside>
    );
  }

  const r = detail.data;
  const waiting = r.status === 'PENDING_APPROVAL';
  const matched = waiting && r.match === 'POTENTIAL_MATCH';
  // What the server allows now (a match, or a decision made elsewhere, takes it away).
  const can = (action: 'APPROVE' | 'DECLINE') => r.allowedActions.includes(action);
  const badge = STATUS_BADGE[r.status];
  return (
    <aside aria-labelledby="su-panel" className={card} data-testid="sign-up-panel">
      <PanelTitle
        title={matched ? 'Resolve Existing Account' : 'Sign-up Request'}
        onClose={onClose}
      />
      <div className="mt-4 flex min-w-0 items-center gap-3">
        <Avatar name={r.name} size="lg" />
        <div className="min-w-0">
          <p className="font-semibold text-heading">{r.name}</p>
          <p className="text-sm text-muted wrap-anywhere">{r.email}</p>
        </div>
        <Badge tone={badge.tone}>{badge.text}</Badge>
      </div>
      <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">Phone</dt>
        <dd className="text-text">{r.phone ? formatPhone(r.phone) : 'Not given'}</dd>
        <dt className="text-muted">Account type</dt>
        <dd className="text-text">{ACCOUNT_TYPES[r.accountType]}</dd>
        {r.business ? (
          <>
            <dt className="text-muted">Business</dt>
            <dd className="text-text wrap-anywhere">{r.business.name}</dd>
            <dt className="text-muted">Business address</dt>
            <dd className="text-text wrap-anywhere">{addressText(r.business)}</dd>
            <dt className="text-muted">EIN</dt>
            <dd className="text-text">
              {r.business.einStatus ? EIN_ANSWER[r.business.einStatus] : 'Not answered'}
            </dd>
          </>
        ) : null}
        <dt className="text-muted">Submitted</dt>
        <dd className="text-text">{momentText(r.signedUpAt)}</dd>
        <dt className="text-muted">Request ID</dt>
        <dd className="font-mono text-xs text-text wrap-anywhere">{r.clientAccountId}</dd>
      </dl>
      <p className="mt-2 text-xs text-muted">
        Contact details in a sign-up are what the applicant typed. They prove nothing on their own.
      </p>

      {r.classificationReview ? (
        <div
          className="mt-4 flex items-start gap-3 rounded-lg border border-warning bg-warning-soft p-4"
          data-testid="classification-review"
        >
          <Warning aria-hidden weight="fill" className="mt-0.5 size-5 shrink-0 text-warning" />
          <div className="text-sm">
            <p className="font-semibold text-warning">Account type to confirm</p>
            <p className="text-text">
              {r.name} was not sure whether this is an Individual or a Business account. Confirm the
              type when you approve.
            </p>
          </div>
        </div>
      ) : null}

      {matched ? <MatchReview request={r} onNotice={onNotice} onClose={onClose} /> : null}
      {waiting && !matched ? (
        <div className="mt-4 flex items-start gap-3 rounded-lg border border-divider bg-success-soft p-4">
          <CheckCircle aria-hidden weight="fill" className="mt-0.5 size-5 shrink-0 text-success" />
          <div className="text-sm">
            <p className="font-semibold text-success">No match found</p>
            <p className="text-text">
              {r.candidates.length
                ? 'Your firm reviewed the possible matches. None holds this request back.'
                : 'No client of your firm has this email or phone number.'}
            </p>
            {/* R23: what became of each possible match stays in view. */}
            {r.candidates.length ? (
              <ul className="mt-2 flex flex-col gap-1" data-testid="resolved-matches">
                {r.candidates.map((c) => (
                  <li key={c.clientId} className="text-text">
                    {c.clientNumber} · {c.displayName}: {RESOLUTION_TEXT[c.resolution]}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      ) : null}

      {waiting ? (
        <div className="mt-5 border-t border-divider pt-4">
          <p className="text-sm text-text">
            New applicants: Approve / Decline after authorized review.
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            <Button
              disabled={!can('APPROVE')}
              aria-describedby="su-approve-note"
              onClick={() => setDeciding('approve')}
            >
              Approve
            </Button>
            <Button
              variant="outline"
              disabled={!can('DECLINE')}
              onClick={() => setDeciding('decline')}
            >
              Decline
            </Button>
          </div>
          <p id="su-approve-note" className="mt-2 text-xs text-muted">
            {matched
              ? 'Approve stays off while this request may belong to a client your firm already has.'
              : 'Approval decisions require an authorized role.'}
          </p>
        </div>
      ) : (
        <>
          <Decision request={r} />
          <EmailDelivery request={r} onNotice={onNotice} />
        </>
      )}

      <ApproveDialog
        signUp={deciding === 'approve' ? r : null}
        onClose={() => setDeciding(null)}
        onDone={(done) => {
          setDeciding(null);
          onNotice({
            ok: true,
            text: `${r.name} is approved and can now use your client portal.`,
            clientId: done.clientId,
          });
        }}
      />
      <DeclineDialog
        signUp={deciding === 'decline' ? r : null}
        onClose={() => setDeciding(null)}
        onDone={() => {
          setDeciding(null);
          onNotice({ ok: true, text: `${r.name}'s sign-up was declined.` });
        }}
      />
    </aside>
  );
}

/** "456 Fake St, Suite 2, Lawrenceville, GA 30046". */
const addressText = (b: NonNullable<ClientSignUpDetail['business']>) =>
  [b.addressLine1, b.addressLine2, b.city, [b.state, b.postalCode].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(', ');

function PanelTitle({ title, onClose }: { title: string; onClose?: () => void }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <h2
        id="su-panel"
        className="flex flex-wrap items-center gap-3 font-display text-xl font-bold text-heading"
      >
        {title}
        <Badge tone="neutral">STAFF ONLY</Badge>
      </h2>
      {onClose ? (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close the request"
          className="flex size-10 shrink-0 items-center justify-center rounded-control text-muted hover:bg-canvas"
        >
          <X aria-hidden weight="bold" className="size-5" />
        </button>
      ) : null}
    </div>
  );
}

/** A potential match: the existing record(s), the checks recorded for each, and the decisions. */
function MatchReview({
  request,
  onNotice,
  onClose,
}: {
  request: ClientSignUpDetail;
  onNotice: (notice: Notice) => void;
  onClose: () => void;
}) {
  const [checking, setChecking] = useState<SignUpCandidate | null>(null);
  const [resolving, setResolving] = useState<{
    kind: 'RESTORE_ACCESS' | 'LINK';
    candidate: SignUpCandidate;
  } | null>(null);
  const [notMatch, setNotMatch] = useState(false);
  const [separate, setSeparate] = useState(false);
  const [overriding, setOverriding] = useState(false);
  const [keeping, setKeeping] = useState(false);
  const open = request.candidates.filter(stillOpen);
  const done = (text: string, clientId?: string) => {
    setResolving(null);
    onNotice({ ok: true, text, ...(clientId ? { clientId } : {}) });
  };
  return (
    <>
      <div
        className="mt-4 rounded-lg border border-warning bg-warning-soft p-4"
        data-testid="match-alert"
      >
        <div className="flex items-start gap-3">
          <Warning aria-hidden weight="fill" className="mt-0.5 size-6 shrink-0 text-warning" />
          <div className="min-w-0 text-sm">
            <p className="font-semibold text-warning">
              Potential Match — Automatic Approval Paused
            </p>
            <p className="mt-1 text-text">
              Keep this request pending. Review the existing client record before granting access.
            </p>
            <ul className="mt-3 flex flex-col gap-2">
              {request.candidates.map((c) => (
                <li key={c.clientId} className="flex flex-col gap-1">
                  <OriginLink
                    href={`/clients/${c.clientId}`}
                    className="inline-flex min-h-10 w-fit items-center gap-2 rounded-control border border-action bg-surface px-3 font-medium text-action hover:bg-accent-soft"
                  >
                    <ArrowSquareOut aria-hidden weight="bold" className="size-4" />
                    View existing client record
                    <span className="sr-only">
                      {' '}
                      {c.clientNumber}, {c.displayName}
                    </span>
                  </OriginLink>
                  <span className="text-xs text-muted">
                    {c.clientNumber} · {c.displayName} · same {matchedOnText(c.matchedOn)}
                    {c.hasPortalLogin ? ' · has a portal login' : ''}
                    {c.resolution === 'NOT_A_MATCH' ? ' · marked not a match' : ''}
                    {c.resolution === 'OVERRIDDEN' ? ' · overridden' : ''}
                  </span>
                  {/* BA-06: the record the firm's portal invitation was sent to. */}
                  {c.invited ? (
                    <span className="w-fit" data-testid={`invited-${c.clientNumber}`}>
                      <Badge tone="info">Invited to the portal as Client ID {c.clientNumber}</Badge>
                    </span>
                  ) : null}
                  <MatchComparison request={request} candidate={c} />
                </li>
              ))}
            </ul>
            <p className="mt-3 font-medium text-heading" data-testid="match-next-step">
              {nextStepText(request.candidates, request.allowedActions)}
            </p>
          </div>
        </div>
      </div>

      {open.map((c) => (
        <div key={c.clientId} className="mt-5" data-testid={`checks-${c.clientNumber}`}>
          <fieldset aria-describedby={`su-checks-${c.clientId}`}>
            <legend className="font-semibold text-heading">
              Required before restoring or linking
              {open.length > 1 ? ` (${c.clientNumber})` : ''}
            </legend>
            {CHECKS.map((check) => (
              <Checkbox
                key={check.label}
                label={check.label}
                disabled
                checked={!!c.checks && check.done(c.checks)}
                readOnly
              />
            ))}
            <p id={`su-checks-${c.clientId}`} className="text-sm text-muted">
              {c.checks
                ? `Recorded${c.checks.actorName ? ` by ${c.checks.actorName}` : ''}, ${momentText(c.checks.recordedAt)}. They count until ${momentText(c.checks.expiresAt)}.`
                : 'Not recorded yet. Do not rely on new contact details from this request.'}
            </p>
          </fieldset>
          <Button variant="secondary" className="mt-2" onClick={() => setChecking(c)}>
            Record Checks
          </Button>
          <div className="mt-4 border-t border-divider pt-4">
            <p className="text-sm text-text">
              {c.hasPortalLogin
                ? 'This record already has a portal login: restore its access, never a second login.'
                : 'Preserve the existing Client ID. No duplicate profile is created.'}
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              <Button
                disabled={!c.actions.includes('RESTORE_ACCESS')}
                aria-describedby={`su-resolve-${c.clientId}`}
                onClick={() => setResolving({ kind: 'RESTORE_ACCESS', candidate: c })}
              >
                Restore Access
              </Button>
              <Button
                disabled={!c.actions.includes('LINK')}
                aria-describedby={`su-resolve-${c.clientId}`}
                onClick={() => setResolving({ kind: 'LINK', candidate: c })}
              >
                Link Existing Record
              </Button>
            </div>
            <p id={`su-resolve-${c.clientId}`} className="mt-2 text-xs text-muted">
              {c.actions.length
                ? 'The checks recorded allow this now.'
                : 'Available only after all three checks are recorded, with the client’s permission for it, in the last 24 hours.'}
            </p>
          </div>
        </div>
      ))}

      <div className="mt-4 flex flex-wrap gap-3 border-t border-divider pt-4">
        <Button variant="outline" onClick={() => setKeeping(true)}>
          Keep Pending
        </Button>
        {request.allowedActions.includes('NOT_A_MATCH') ? (
          <Button variant="outline" onClick={() => setNotMatch(true)}>
            Not a Match
          </Button>
        ) : null}
        {request.allowedActions.includes('OVERRIDE_MATCH') ? (
          <Button variant="outline" onClick={() => setOverriding(true)}>
            Override Match
          </Button>
        ) : null}
        {/* Clients Review 3 R02: a different person with the same phone or business contact. */}
        {request.allowedActions.includes('APPROVE_SEPARATE') ? (
          <Button onClick={() => setSeparate(true)}>Approve as Separate Account</Button>
        ) : null}
      </div>

      <ChecksDialog request={request} candidate={checking} onClose={() => setChecking(null)} />
      <ResolveDialog
        request={request}
        action={resolving}
        onClose={() => setResolving(null)}
        onDone={done}
      />
      <NotAMatchDialog
        request={request}
        open={notMatch}
        onClose={() => setNotMatch(false)}
        onDone={(text) => {
          setNotMatch(false);
          onNotice({ ok: true, text });
        }}
      />
      <OverrideMatchDialog
        request={request}
        open={overriding}
        onClose={() => setOverriding(false)}
        onDone={(text) => {
          setOverriding(false);
          onNotice({ ok: true, text });
        }}
      />
      <ApproveSeparateDialog
        request={request}
        open={separate}
        onClose={() => setSeparate(false)}
        onDone={(text, clientId) => {
          setSeparate(false);
          onNotice({ ok: true, text, clientId });
        }}
      />
      <KeepPendingDialog
        request={request}
        open={keeping}
        onClose={() => setKeeping(false)}
        onDone={(text) => {
          setKeeping(false);
          onNotice({ ok: true, text });
          onClose();
        }}
      />
    </>
  );
}

/** A decided request: its outcome instead of action buttons. */
function Decision({ request: r }: { request: ClientSignUpDetail }) {
  const last = [...r.history].reverse().find((h) => h.kind === 'APPROVED' || h.kind === 'DECLINED');
  const by = r.automatic
    ? ' automatically, by your Automatic Approval rule'
    : last?.actorName
      ? ` by ${last.actorName}`
      : '';
  if (r.status === 'APPROVED') {
    return (
      <div className="mt-4 flex items-start gap-3 rounded-lg border border-divider bg-success-soft p-4">
        <CheckCircle aria-hidden weight="fill" className="mt-0.5 size-5 shrink-0 text-success" />
        <div className="min-w-0 text-sm">
          <p className="font-semibold text-success">
            Approved{r.approvedAt ? ` ${dayText(r.approvedAt)}` : ''}
            {by}
          </p>
          {r.client ? (
            <p className="mt-1 text-text">
              Client ID {r.client.clientNumber} ·{' '}
              <Link href={`/clients/${r.client.clientId}`} className="text-link hover:underline">
                Open client record
              </Link>
            </p>
          ) : (
            <p className="mt-1 text-text">This login is not linked to a client record.</p>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="mt-4 flex items-start gap-3 rounded-lg border border-divider bg-danger-soft p-4">
      <Prohibit aria-hidden weight="fill" className="mt-0.5 size-5 shrink-0 text-danger" />
      <div className="min-w-0 text-sm">
        <p className="font-semibold text-danger">
          Declined{r.declinedAt ? ` ${dayText(r.declinedAt)}` : ''}
          {by}
        </p>
        <p className="mt-1 text-text">
          {r.declineReason
            ? `Reason (your firm only): ${r.declineReason}`
            : 'No reason was recorded.'}
        </p>
      </div>
    </div>
  );
}

/**
 * Q44 D2.13: the decision's email when it did not go out (approve or Restore Access record it),
 * with Retry Email for the approval notice. Once a retry goes out it says so.
 */
function EmailDelivery({
  request: r,
  onNotice,
}: {
  request: ClientSignUpDetail;
  onNotice: (notice: Notice) => void;
}) {
  const retry = useApiMutation(
    () => api.clientSignUps.retryEmail(r.clientAccountId, { idempotencyKey: crypto.randomUUID() }),
    { invalidate: [...SIGN_UPS] },
  );
  const d = r.emailDelivery;
  if (!d) return null;
  const which = d.email === 'APPROVAL' ? 'approval email' : 'recovery email';
  const tries = `${d.attempts} ${d.attempts === 1 ? 'attempt' : 'attempts'}`;
  if (d.status === 'SENT') {
    return (
      <p data-testid="email-delivery" className="mt-3 text-sm text-success">
        The {which} went out {momentText(d.at)} ({tries}).
      </p>
    );
  }
  const canRetry = r.allowedActions.includes('RETRY_EMAIL');
  return (
    <div
      data-testid="email-delivery"
      className="mt-3 flex items-start gap-3 rounded-lg border border-divider bg-warning-soft p-4"
    >
      <Warning aria-hidden weight="fill" className="mt-0.5 size-5 shrink-0 text-warning" />
      <div className="min-w-0 text-sm">
        <p className="font-semibold text-heading">The {which} did not go out</p>
        <p className="mt-1 text-text">
          {d.email === 'APPROVAL'
            ? 'The client can use the portal but was not told. '
            : 'Ask the client to use Forgot Password on the portal sign-in page. '}
          Last tried {momentText(d.at)} ({tries}).
        </p>
        {canRetry ? (
          <Button
            variant="secondary"
            className="mt-3"
            disabled={retry.isPending}
            onClick={() =>
              retry.mutate(undefined, {
                onSuccess: (next) =>
                  onNotice(
                    next.emailDelivery?.status === 'SENT'
                      ? { ok: true, text: `The approval email went to ${r.email}.` }
                      : {
                          ok: false,
                          text: 'The approval email still did not go out. Try again later.',
                        },
                  ),
                onError: (error) =>
                  onNotice({ ok: false, text: errorMessage(error, SIGN_UP_ERRORS) }),
              })
            }
          >
            {retry.isPending ? 'Sending…' : 'Retry Email'}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** The open request's history under the list (the design's Activity), oldest first. */
export function RequestActivity({ id }: { id: string }) {
  const detail = useSignUp(id);
  return (
    <section aria-labelledby="su-activity">
      <h2 id="su-activity" className="font-display text-lg font-bold text-heading">
        Activity
      </h2>
      {!id ? (
        <p className="mt-2 text-sm text-muted">Select a request to see its activity.</p>
      ) : detail.isPending ? (
        <Skeleton className="mt-3 h-12 w-full" />
      ) : !detail.data ? (
        <p className="mt-2 text-sm text-muted">The activity can&apos;t be shown right now.</p>
      ) : (
        <ol className="mt-3 flex flex-col" data-testid="sign-up-activity">
          {detail.data.history.map((event, i, all) => (
            <li key={`${event.kind}-${event.at}`} className="relative flex gap-4 pb-4 last:pb-0">
              {i < all.length - 1 ? (
                <span aria-hidden className="absolute left-[7px] top-4 h-full w-0.5 bg-divider" />
              ) : null}
              <span aria-hidden className="relative mt-1 size-4 shrink-0 rounded-full bg-action" />
              <span className="text-sm">
                <span className="block font-medium text-heading">
                  {EVENT_TEXT[event.kind]}
                  {event.actorName
                    ? ` by ${event.actorName}`
                    : event.kind === 'APPROVED' && detail.data?.automatic
                      ? ' automatically'
                      : ''}
                </span>
                {event.note ? (
                  <span className="block text-text wrap-anywhere">“{event.note}”</span>
                ) : null}
                {event.evidence ? (
                  <span className="block text-text wrap-anywhere">Checked: “{event.evidence}”</span>
                ) : null}
                <time dateTime={event.at} className="text-muted">
                  {momentText(event.at)}
                </time>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
