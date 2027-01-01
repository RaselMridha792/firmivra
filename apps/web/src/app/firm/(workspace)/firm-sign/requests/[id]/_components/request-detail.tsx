'use client';

import {
  ESIGN_ERRORS,
  ESIGN_OPEN_STATUSES,
  type EsignAccessRole,
  type EsignDownloadFile,
  type EsignRequestDetail,
} from '@firmivra/types';
import { Button, Card } from '@firmivra/ui';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { EsignGate } from '../../../../../../../components/esign/esign-gate';
import { filedFiles } from '../../../../../../../components/esign/filed-to';
import { inPersonWhy } from '../../../../../../../components/esign/in-person-why';
import { canCreate, isOwnerOrAdmin } from '../../../../../../../components/esign/esign-role';
import { shortDate } from '../../../../../../../components/esign/format';
import { StatusBadge } from '../../../../../../../components/esign/status-badge';
import { OriginLink } from '../../../../../../../components/origin-link';
import { PageState } from '../../../../../../../components/page-state';
import { useFirmTimeZone } from '../../../../intake-forms/_components/expiry';
import { useMe } from '../../../../../../../components/signed-in';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';
import { RecipientActions } from './recipient-actions';
import { RequestActions } from './request-actions';
import { Delivery } from './delivery';
import { Recipients } from './recipients';
import { SaveAsTemplate } from './save-as-template';
import { SignerFiles } from './signer-files';
import { Timeline, useEvents } from './timeline';

/** One signature request (/firm-sign/requests/{id}): where it is, who signed, and what happened. */
export function RequestDetail({ id }: { id: string }) {
  return <EsignGate>{(role) => <Detail id={id} role={role} />}</EsignGate>;
}

/** Whether a signer who is asked for a file can still add one. */
const mayAddFiles = (r: EsignRequestDetail) =>
  ESIGN_OPEN_STATUSES.some((s) => s === r.status) &&
  r.recipients.some(
    (x) =>
      x.status !== 'SIGNED' &&
      r.fields.some((f) => f.type === 'ATTACHMENT' && f.recipientId === x.id),
  );

function Detail({ id, role }: { id: string; role: EsignAccessRole | null }) {
  const request = useApiQuery(['esign', 'requests', id], () => api.esign.get(id));
  // The timeline's data, loading alongside the request rather than after it.
  useEvents(id);
  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/firm-sign/requests"
        className="inline-flex min-h-11 items-center gap-2 self-start text-sm font-medium text-link hover:underline"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Signature requests
      </Link>
      {/* The page keeps a heading while it loads or fails. */}
      {!request.data && (
        <h1 data-testid="page-title" className="sr-only">
          Signature request
        </h1>
      )}
      <PageState query={request} isEmpty={() => false}>
        {(r) => (
          <>
            <Header r={r} canSave={canCreate(role)} />
            <Notices r={r} />
            {/* Stacked: recipients, details, timeline. From xl the details sit beside both. */}
            <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start">
              <Recipients
                recipients={r.recipients}
                ordered={r.routing === 'SEQUENTIAL'}
                needsApproval={r.status === 'NEEDS_APPROVAL'}
                actions={(x) => <RecipientActions r={r} x={x} />}
              />
              <div className="flex flex-col gap-6 xl:col-start-2 xl:row-span-2 xl:row-start-1">
                <Facts r={r} role={role} />
                {/* FS-014: once it went out, how each recipient's emails went. */}
                {r.sentAt && <Delivery id={id} />}
                {r.allowedActions.includes('DOWNLOAD') && <Downloads r={r} />}
                {r.sentAt && r.fields.some((f) => f.type === 'ATTACHMENT') && (
                  <SignerFiles id={id} waiting={mayAddFiles(r)} save={save} />
                )}
                {r.internalNote && (
                  <Card>
                    <h2 className="mb-2 font-display text-2xl text-heading">Internal note</h2>
                    <p className="text-sm whitespace-pre-line text-text">{r.internalNote}</p>
                    <p className="mt-2 text-xs text-muted">Only your firm sees this.</p>
                  </Card>
                )}
              </div>
              <Timeline id={id} />
            </div>
          </>
        )}
      </PageState>
    </div>
  );
}

/** What the request waits on, in a sentence. */
function nextStep(r: EsignRequestDetail): string | null {
  const edit = r.allowedActions.includes('EDIT');
  const names = r.nextAction.waitingOn.join(', ');
  switch (r.nextAction.kind) {
    case 'FINISH_DRAFT':
      return edit ? 'Not sent yet: finish preparing it.' : 'Not sent yet.';
    case 'AWAIT_APPROVAL':
      if (r.allowedActions.includes('APPROVE')) return 'Waiting for your approval.';
      return names ? `Waiting for approval from ${names}.` : 'Waiting for approval.';
    case 'AWAIT_SIGNATURE':
      return names ? `Waiting for ${names} to sign.` : 'Waiting for signatures.';
    default:
      return null;
  }
}

function Header({ r, canSave }: { r: EsignRequestDetail; canSave: boolean }) {
  const next = nextStep(r);
  const edit = r.allowedActions.includes('EDIT');
  const inPerson = r.allowedActions.includes('START_IN_PERSON') && !inPersonWhy(r);
  // FS-C06 / FS-D01: someone signs in person, but not now: say why instead of hiding the way in.
  const notNow = r.recipients.some((x) => x.delivery === 'IN_PERSON') ? inPersonWhy(r) : null;
  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1
          data-testid="page-title"
          className="min-w-0 font-display text-3xl wrap-anywhere text-heading"
        >
          {r.title}
        </h1>
        <span data-testid="request-status">
          <StatusBadge status={r.status} />
        </span>
      </div>
      {next && <p className="text-text">{next}</p>}
      {(edit || inPerson || notNow) && (
        <div className="flex flex-wrap gap-3">
          {edit && (
            <Link href={`/firm-sign/requests/${r.id}/prepare`} className={LINK_BUTTON}>
              Continue preparing
            </Link>
          )}
          {inPerson && (
            <Link href={`/firm-sign/in-person/${r.id}`} className={LINK_BUTTON}>
              Sign in person
            </Link>
          )}
          {notNow && (
            <div className="flex flex-col gap-1">
              <Button variant="secondary" disabled aria-describedby="in-person-why">
                Sign in person
              </Button>
              <p id="in-person-why" data-testid="in-person-why" className="text-sm text-muted">
                {notNow}
              </p>
            </div>
          )}
        </div>
      )}
      {/* Any request with pages can become a template; a Viewer can't make one. */}
      <RequestActions
        r={r}
        extra={canSave && r.pagePlan.length > 0 ? <SaveAsTemplate r={r} /> : null}
      />
    </Card>
  );
}

/** The look of the primary Button, for a link (packages/ui has no link button yet). */
const LINK_BUTTON =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-control bg-action px-4 py-2 text-sm font-medium text-on-action transition-colors hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

/** When it ended (by its status), or when it expires while it is not closed. */
function ended(r: EsignRequestDetail, zone?: string): [string, string] {
  switch (r.status) {
    case 'COMPLETED':
      return ['Completed', shortDate(r.completedAt, zone)];
    case 'VOIDED':
      return ['Voided', shortDate(r.voidedAt, zone)];
    case 'DECLINED':
      return ['Declined', shortDate(r.declinedAt, zone)];
    case 'EXPIRED':
      return ['Expired', shortDate(r.expiredAt, zone)];
    default:
      return ['Expires', shortDate(r.expiresAt, zone)];
  }
}

/** Only actions an approver gets on a request they reach as its approver alone. */
const APPROVER_ONLY = ['APPROVE', 'DOWNLOAD'];

function Facts({ r, role }: { r: EsignRequestDetail; role: EsignAccessRole | null }) {
  const { me } = useMe();
  const zone = useFirmTimeZone();
  const signers = r.recipients.filter((x) => x.kind === 'SIGNER').length;
  // A caller who reaches the request only as its approver may not open the client's record.
  const clientLink =
    isOwnerOrAdmin(role) ||
    r.sender.userId === me.user.id ||
    r.allowedActions.some((a) => !APPROVER_ONLY.includes(a));
  const filed = filedFiles(r);
  const rows: [string, string][] = [
    ['Engagement', r.engagement?.title ?? '–'],
    [r.status === 'DRAFT' ? 'Prepared by' : 'Sent by', r.sender.name],
    ['Created', shortDate(r.createdAt, zone)],
    ['Sent', shortDate(r.sentAt, zone)],
    ended(r, zone),
    ...(signers > 1
      ? [
          ['Signing order', r.routing === 'SEQUENTIAL' ? 'One after another' : 'All at once'] as [
            string,
            string,
          ],
        ]
      : []),
    ['Pages', String(r.pagePlan.length)],
  ];
  return (
    <Card>
      <h2 className="mb-4 font-display text-2xl text-heading">Details</h2>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        <div className="contents">
          <dt className="text-muted">Client</dt>
          <dd data-testid="request-client" className="break-words text-text">
            {r.client && clientLink ? (
              <Link href={`/clients/${r.client.id}`} className="text-link hover:underline">
                {r.client.displayName}
              </Link>
            ) : (
              (r.client?.displayName ?? '–')
            )}
          </dd>
        </div>
        {clientLink && r.client && filed.length > 0 && (
          // FS-R32: the signed PDF and certificate as filed in the client's Documents.
          <div className="contents">
            <dt className="text-muted">Filed in Documents</dt>
            <dd data-testid="request-filed" className="flex flex-col items-start gap-1">
              {filed.map((f) => (
                <OriginLink
                  key={f.id}
                  href={`/documents/${f.id}`}
                  data-testid={f.testId}
                  className="text-link hover:underline"
                >
                  {f.label}
                </OriginLink>
              ))}
              <Link
                href={`/clients/${r.client.id}/documents`}
                data-testid="filed-client-documents"
                className="text-link hover:underline"
              >
                {"All of the client's documents"}
              </Link>
            </dd>
          </div>
        )}
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="break-words text-text">{v}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** Why it ended, and the request it replaced or was replaced by. */
function Notices({ r }: { r: EsignRequestDetail }) {
  const zone = useFirmTimeZone();
  const approvals = r.approvalNotes.filter((a) => a.note);
  const again = r.recipients.filter((x) => x.reSignRequired);
  const any =
    r.voidedAt || r.replacedByRequestId || r.replacesRequestId || r.expiredAt || approvals.length;
  if (!any) return null;
  const nameOf = (id: string) => r.recipients.find((x) => x.id === id)?.name ?? 'An approver';
  return (
    <Card data-testid="notices" className="flex flex-col gap-2 text-sm text-text">
      {r.voidedAt && (
        <p>
          Voided {shortDate(r.voidedAt, zone)}
          {r.voidedBy && ` by ${r.voidedBy.name}`}
          {r.voidReason && `. Reason: ${r.voidReason}`}
        </p>
      )}
      {r.replacedByRequestId && (
        <p>
          It was replaced by{' '}
          <Link
            href={`/firm-sign/requests/${r.replacedByRequestId}`}
            className="text-link underline"
          >
            a new request
          </Link>
          .
        </p>
      )}
      {r.replacesRequestId && (
        <p>
          {r.correctionVersion ? `Correction ${r.correctionVersion} of ` : 'This replaces '}
          <Link href={`/firm-sign/requests/${r.replacesRequestId}`} className="text-link underline">
            {r.correctionVersion ? 'the original' : 'an earlier request'}
          </Link>
          {r.correctionVersion ? ', which stays as it was.' : '.'}
        </p>
      )}
      {again.length > 0 && (
        <p data-testid="correction-sign-again">
          Signs again (signed the original): {again.map((x) => x.name).join(', ')}.
        </p>
      )}
      {r.correction && <CorrectionFacts c={r.correction} />}
      {r.expiredAt && <p>Expired {shortDate(r.expiredAt, zone)} before everyone signed.</p>}
      {approvals.map((a) => (
        <p key={`${a.recipientId}-${a.decision}-${a.note}`}>
          {nameOf(a.recipientId)} {a.decision === 'APPROVE' ? 'approved' : 'asked for changes'}:{' '}
          {a.note}
        </p>
      ))}
    </Card>
  );
}

/** A 5-minute link: saved straight away, without leaving the page. */
function save(url: string) {
  const a = document.createElement('a');
  a.href = url;
  // The storage link is sent as an attachment, so the browser saves it and stays on this page.
  a.download = '';
  a.click();
}

/** The signed PDF and certificate once completed; the packet as sent before that. */
function Downloads({ r }: { r: EsignRequestDetail }) {
  const files: [EsignDownloadFile, string][] =
    r.status === 'COMPLETED'
      ? [
          ['final', 'Signed document'],
          ['certificate', 'Completion certificate'],
          ['original', 'Document as sent'],
        ]
      : [['original', 'Document as sent']];
  const download = useApiMutation((file: EsignDownloadFile) => api.esign.download(r.id, file), {
    invalidate: ['esign', 'requests', r.id, 'events'],
  });
  // FS-D04 / FS-010: the user can see which file is being prepared and retry a failed link.
  const [requested, setRequested] = useState<EsignDownloadFile | null>(null);
  const labels = Object.fromEntries(files) as Record<EsignDownloadFile, string>;
  const run = (file: EsignDownloadFile) => {
    setRequested(file);
    download.reset();
    download.mutate(file, {
      onSuccess: ({ url }) => {
        save(url);
        setRequested(null);
      },
    });
  };
  return (
    <Card>
      <h2 className="mb-4 font-display text-2xl text-heading">Download</h2>
      <div className="flex flex-col gap-2">
        {files.map(([file, label]) => {
          const primary = r.status === 'COMPLETED' && (file === 'final' || file === 'certificate');
          return (
            <Button
              key={file}
              variant={primary ? 'primary' : 'secondary'}
              disabled={download.isPending}
              onClick={() => run(file)}
            >
              {label}
            </Button>
          );
        })}
      </div>
      {download.isPending && requested && (
        <p role="status" aria-live="polite" className="mt-2 text-sm text-muted">
          Preparing {labels[requested]}…
        </p>
      )}
      {download.error && (
        <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-danger">
          <span>{errorMessage(download.error, ESIGN_ERRORS)}</span>
          {requested && (
            <Button
              variant="secondary"
              disabled={download.isPending}
              onClick={() => run(requested)}
            >
              Try again
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

/** FS-N12: what the sent correction changed, and the packet's fingerprint before and after. */
function CorrectionFacts({ c }: { c: NonNullable<EsignRequestDetail['correction']> }) {
  const zone = useFirmTimeZone();
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  return (
    <div data-testid="correction-facts" className="flex flex-col gap-1">
      <p>
        Sent {shortDate(c.createdAt, zone)}. Reason: {c.reason}. Changed:{' '}
        {n(c.changed.documents, 'file', 'files')}, {n(c.changed.fields, 'field', 'fields')},{' '}
        {n(c.changed.senderValues, 'value your firm filled in', 'values your firm filled in')}.
      </p>
      <p className="text-xs break-all text-muted">
        SHA-256 before: {c.beforeSha256}. After: {c.afterSha256}.
      </p>
    </div>
  );
}
