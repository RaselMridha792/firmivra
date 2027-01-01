'use client';

import {
  DOCUMENT_ERRORS,
  type MyDocumentRequest,
  type MyRequestPacketRow,
  NotAvailableRequest,
} from '@firmivra/types';
import { Badge, Button, Input } from '@firmivra/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { openLinkInNewTab } from '../../../../../../../lib/open-link';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';
import { MY_TASK_LABELS, MY_TASK_TONES, taskDue } from '../../../_components/my-task-shared';

const STATUS: Record<
  MyDocumentRequest['status'],
  [string, 'info' | 'success' | 'warning' | 'danger' | 'neutral']
> = {
  REQUESTED: ['Requested', 'info'],
  REJECTED: ['Needs a new file', 'danger'],
  SUBMITTED: ['Waiting for review', 'info'],
  ACCEPTED: ['Accepted', 'success'],
  NOT_AVAILABLE: ["You don't have it", 'neutral'],
  CANCELLED: ['Cancelled', 'neutral'],
};
const dueText = (d: string) =>
  new Date(`${d}T00:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
const PACKET_LABELS: Record<MyRequestPacketRow['view'], string> = {
  NOT_STARTED: 'Not started',
  IN_PROGRESS: 'In progress',
  READY: 'Ready to submit',
  SUBMITTED: 'Submitted',
  COMPLETED: 'Completed',
  EXPIRED: 'Expired',
  CANCELLED: 'Cancelled',
};
const PACKET_TONES = {
  NOT_STARTED: 'info',
  IN_PROGRESS: 'warning',
  READY: 'success',
  SUBMITTED: 'info',
  COMPLETED: 'success',
  EXPIRED: 'neutral',
  CANCELLED: 'neutral',
} as const;
const open = (r: MyDocumentRequest) => r.status === 'REQUESTED' || r.status === 'REJECTED';
/** R07: before the firm reviews it, a sent file can be replaced on the same request. */
const replaceable = (r: MyDocumentRequest) => r.status === 'SUBMITTED';
const fileDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/**
 * "Your Next Steps": the documents the firm asked for. An open one can be uploaded (it opens the
 * pop-up for that service and request) or answered with "I don't have this". T16: the tasks the
 * firm shows the client are here too, each opening its own page.
 */
export function DocumentRequests({
  slug,
  onUpload,
  focusId,
  onFocused,
}: {
  slug: string;
  onUpload: (request: MyDocumentRequest) => void;
  /** Client Portal Review 3 R02: a request Home or a notice named (`?request=`). */
  focusId?: string;
  /** Called once that request is shown: whether it is in the list. */
  onFocused?: (found: boolean) => void;
}) {
  const requests = useApiQuery(['my-documents', slug, 'requests'], () =>
    api.myDocuments(slug).requests(),
  );
  // Items of a request packet show as their packet (one row that opens it), not one by one.
  const packets = useApiQuery(['my-documents', slug, 'packets'], () =>
    api.myDocuments(slug).packets(),
  );
  const router = useRouter();
  // The named request comes into view with its upload open, once per address: a notice or link
  // for another request while Documents is open opens that one too (the lead's Dec 13 review).
  // One no longer waiting is marked in the list with its status and files (Client Portal Review 3
  // R01: View Items' View on a done request opens that request); one not in the list says so. A
  // notice may name a packet, or a request inside one (Business Action Items, a notice): its
  // packet's page opens instead, as a packet's requests share it.
  const focusedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!focusId) {
      // Cleared (the upload closed): the same link clicked again opens it again.
      focusedRef.current = null;
      return;
    }
    if (focusedRef.current === focusId || !requests.data || !packets.data) return;
    focusedRef.current = focusId;
    const inPacket = requests.data.find((x) => x.id === focusId && x.packet)?.packet?.id;
    if (inPacket || packets.data.some((p) => p.id === focusId)) {
      router.replace(`/${slug}/requests/${inPacket ?? focusId}`);
      return;
    }
    const r = requests.data.find((x) => x.id === focusId && !x.packet);
    const waiting = !!r && (r.status === 'REQUESTED' || r.status === 'REJECTED');
    if (r) document.getElementById(`request-${r.id}`)?.scrollIntoView({ block: 'center' });
    if (r && waiting) onUpload(r);
    onFocused?.(!!r);
  }, [focusId, requests.data, packets.data, router, slug, onUpload, onFocused]);
  // Client Portal Review One T16: the tasks the firm marks visible to this client.
  const tasks = useApiQuery(['my-tasks', slug], () => api.myTasks(slug).list());
  // R01: a cancelled request shows only when a link names it (View Items' "Canceled or expired").
  const items = (requests.data ?? []).filter(
    (r) => !r.packet && (r.status !== 'CANCELLED' || r.id === focusId),
  );
  // R01: a packet the firm cancelled is left out too: View Items' "Canceled or expired" lists it
  // and opens its own page (a link naming it goes there as well).
  const sent = (packets.data ?? []).filter((p) => p.view !== 'CANCELLED');
  const work = tasks.data ?? [];
  if (items.length === 0 && sent.length === 0 && work.length === 0) return null;
  return (
    <section aria-labelledby="next-steps" className="grid gap-2">
      <h2 id="next-steps" className="font-display text-2xl font-bold text-heading">
        Your Next Steps
      </h2>
      <ul className="grid gap-2">
        {sent.map((p) => (
          <li key={p.id} className="rounded-card border border-border p-4" data-testid="packet-row">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-heading">{p.title}</p>
                <p className="text-sm text-muted">
                  Request #{p.reference} · {p.progress.requiredAnswered} of{' '}
                  {p.progress.requiredTotal} required items uploaded
                  {p.dueOn ? ` · due ${dueText(p.dueOn)}` : ''}
                </p>
              </div>
              <Badge tone={PACKET_TONES[p.view]}>{PACKET_LABELS[p.view]}</Badge>
              <Link
                href={`/${slug}/requests/${p.id}`}
                className="inline-flex h-9 items-center rounded-lg border border-action px-3 text-sm font-semibold text-action"
              >
                {p.status === 'OPEN' && p.view !== 'EXPIRED' ? 'Open request' : 'View'}
              </Link>
            </div>
          </li>
        ))}
        {items.map((r) => (
          <li
            key={r.id}
            id={`request-${r.id}`}
            className={`rounded-card border p-4 ${r.id === focusId ? 'border-action' : 'border-border'}`}
          >
            <RequestRow slug={slug} request={r} onUpload={() => onUpload(r)} />
          </li>
        ))}
        {work.map((t) => {
          const due = taskDue(t);
          return (
            <li key={t.id} className="rounded-card border border-border p-4" data-testid="task-row">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-heading">{t.title}</p>
                  <p className="text-sm text-muted">
                    Task from your firm
                    {t.checklist.total
                      ? ` · ${t.checklist.done} of ${t.checklist.total} steps done`
                      : ''}
                    {due ? ` · due ${due}` : ''}
                  </p>
                </div>
                <Badge tone={MY_TASK_TONES[t.status]}>{MY_TASK_LABELS[t.status]}</Badge>
                <Link
                  href={`/${slug}/requests/tasks/${t.id}`}
                  className="inline-flex h-9 items-center rounded-lg border border-action px-3 text-sm font-semibold text-action"
                >
                  View task
                </Link>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function RequestRow({
  slug,
  request: r,
  onUpload,
}: {
  slug: string;
  request: MyDocumentRequest;
  onUpload: () => void;
}) {
  const [answering, setAnswering] = useState(false);
  const form = useForm<NotAvailableRequest>({
    resolver: zodResolver(NotAvailableRequest),
    defaultValues: { reason: '' },
  });
  const notAvailable = useApiMutation(
    (body: NotAvailableRequest) => api.myDocuments(slug).notAvailable(r.id, body),
    { invalidate: ['my-documents', slug, 'requests'] },
  );
  const [label, tone] = STATUS[r.status];
  // R07: the request's own file, opened on the click so the browser doesn't block the tab.
  const view = useApiMutation((id: string) =>
    openLinkInNewTab(() => api.myDocuments(slug).view(id)),
  );
  const files = r.files ?? [];
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex-1 font-semibold text-heading">{r.title}</p>
        <Badge tone={tone}>{label}</Badge>
      </div>
      <p className="text-sm text-muted">
        {r.service.title}
        {/* F10b: a request made from a tax return names its year. */}
        {r.taxYear ? (
          <span data-testid="request-tax-year">{` · Tax year ${r.taxYear}`}</span>
        ) : null}
      </p>
      {/* Review 2 (Payroll F02): the due date on its own line, as a date. */}
      {r.dueOn ? (
        <p className="text-sm font-medium text-heading" data-testid="request-due">
          Due {dueText(r.dueOn)}
        </p>
      ) : null}
      {r.instructions ? <p className="text-sm text-text">{r.instructions}</p> : null}
      {/* R07: the firm's reason when it asked for a new file, in its own words. */}
      {r.statusNote ? (
        <p
          className={`text-sm break-words ${r.status === 'REJECTED' ? 'text-danger' : 'text-text'}`}
          data-testid="request-reason"
        >
          {r.status === 'REJECTED' ? 'Your firm asked for a new file: ' : 'Note: '}
          {r.statusNote}
        </p>
      ) : null}
      {files.length ? (
        <ul
          className="grid gap-1"
          data-testid="request-files"
          aria-label={`Files sent for ${r.title}`}
        >
          {files.map((f, i) => (
            <li key={f.id} className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 break-all text-text">
                {f.fileName}
                <span className="text-muted">
                  {' '}
                  · sent {fileDay(f.uploadedAt)}
                  {i === 0 && files.length > 1 ? ' · newest' : ''}
                  {i > 0 ? ' · earlier file' : ''}
                </span>
              </span>
              <Button
                variant="secondary"
                disabled={f.status !== 'READY' || view.isPending}
                onClick={() => view.mutate(f.id)}
              >
                {f.status === 'CHECKING'
                  ? 'Checking…'
                  : f.status === 'BLOCKED'
                    ? "Can't be opened"
                    : 'View'}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {view.isError ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(view.error, DOCUMENT_ERRORS)}
        </p>
      ) : null}
      {replaceable(r) ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={onUpload}>
            Replace file
          </Button>
          <span className="text-xs text-muted">
            Sent the wrong file? Replace it before your firm reviews it. Earlier files are kept.
          </span>
        </div>
      ) : null}
      {open(r) && !answering ? (
        <div className="flex flex-wrap gap-2">
          <Button onClick={onUpload} className="bg-firm-button! hover:bg-firm-button-hover!">
            {r.status === 'REJECTED' ? 'Upload a new file' : 'Upload'}
          </Button>
          <Button variant="secondary" onClick={() => setAnswering(true)}>
            I don&apos;t have this
          </Button>
        </div>
      ) : null}
      {open(r) && answering ? (
        <form
          noValidate
          className="grid gap-2"
          onSubmit={form.handleSubmit((body) => notAvailable.mutate(body))}
        >
          <Input
            label="Tell your firm why"
            error={form.formState.errors.reason?.message}
            {...form.register('reason')}
          />
          {notAvailable.isError ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(notAvailable.error, DOCUMENT_ERRORS)}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button
              type="submit"
              disabled={notAvailable.isPending}
              className="bg-firm-button! hover:bg-firm-button-hover!"
            >
              Send
            </Button>
            <Button variant="secondary" onClick={() => setAnswering(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
