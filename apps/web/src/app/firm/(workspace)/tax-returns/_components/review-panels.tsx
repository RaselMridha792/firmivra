'use client';

import type {
  TaxAmountSource,
  TaxApproval,
  TaxAuthorization,
  TaxCheckResult,
  TaxFilingAttempt,
  TaxReturnDetail,
  TaxReturnFiling,
} from '@firmivra/types';
import { Badge, Button, Input, Select, Textarea } from '@firmivra/ui';
import {
  CheckCircle,
  Info,
  PaperPlaneTilt,
  Plus,
  Warning,
  WarningCircle,
  XCircle,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { OriginLink } from '../../../../../components/origin-link';
import { type ReactNode, useState } from 'react';
import { api } from '../../../../../lib/api';
import { ConfirmEventButton } from '../../compliance/_components/confirm-event';
import { useApiQuery } from '../../../../../lib/query';
import {
  Dialog,
  RejectionFields,
  useAct,
  useMembers,
  useRejection,
  type Notice,
} from './return-actions';
import {
  blankIssue,
  IssueFields,
  issueBody,
  type IssueDraft,
  pastReview,
  ResolveRule,
  ReturnIssueChoice,
} from './issues-panel';
import {
  BLOCKER_LABEL,
  TR_KEY,
  card,
  dateTimeText,
  dayText,
  money,
  quiet,
  today,
  jurisdiction,
  nowLocal,
  toIso,
} from './tr-shared';
import { readAmount, roundingHint } from './amount-input';

/** A panel of Frame 2's tabs and Frame 3: a white card with its title row. */
export function Panel({
  title,
  icon: Glyph,
  action,
  children,
  testId,
  id,
}: {
  title: string;
  icon?: typeof CheckCircle;
  action?: ReactNode;
  children: ReactNode;
  testId?: string;
  id?: string;
}) {
  return (
    <section
      id={id}
      className={`${card} flex min-w-0 flex-col gap-3 p-4`}
      aria-label={title}
      data-testid={testId}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-bold text-heading">
          {Glyph ? <Glyph aria-hidden weight="fill" className="size-6 text-action" /> : null}
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export const smallButton =
  'inline-flex min-h-9 items-center gap-1.5 rounded-control border border-action bg-surface px-3 text-sm font-medium text-action hover:bg-accent-soft disabled:border-divider disabled:text-muted';
export const textButton = 'text-sm font-medium text-link hover:underline disabled:text-muted';

/** Loads one part of the return (each refreshes with the module's key). */
export function usePart<T>(returnId: string, part: string, fn: () => Promise<T>) {
  return useApiQuery([...TR_KEY, part, returnId], fn);
}

// ---------- Validation ----------

const CHECK: Record<
  TaxCheckResult,
  { label: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral' }
> = {
  VALID: { label: 'Valid', tone: 'success' },
  WARNING: { label: 'Warning', tone: 'warning' },
  ERROR: { label: 'Error', tone: 'danger' },
  INFO: { label: 'Info', tone: 'info' },
  OPEN: { label: 'Open', tone: 'neutral' },
  DONE: { label: 'Done', tone: 'success' },
};

/**
 * Return Validation: the reviewer's validation checks (critical errors block Ready to File,
 * warnings need acknowledging), and Run Final Validation, which records who checked and when.
 * Firmivra records the review; it does not run IRS schema validation.
 */
export function ValidationPanel({
  detail,
  onNotice,
  compact,
}: {
  detail: TaxReturnDetail;
  onNotice: Notice;
  compact?: boolean;
}) {
  const act = useAct(onNotice);
  const q = usePart(detail.id, 'checklist', () => api.taxReturnWorkspace.checklist(detail.id));
  const items = (q.data ?? []).filter((c) => c.section === 'VALIDATION');
  const [adding, setAdding] = useState(false);
  // Review 2 (TX-F19): each line shows who is responsible and the version, from its open issue;
  // Assign raises that issue on the line (the Validation Issues panel lists it too).
  const issues = usePart(detail.id, 'issues', () => api.taxReturnWorkspace.issues(detail.id));
  const openIssueOf = (lineId: string) =>
    (issues.data ?? []).find((i) => i.step?.id === lineId && !i.resolvedAt);
  const [assigning, setAssigning] = useState<IssueDraft>();
  // Review 2 (TX-F21): a line's result changes with a reason.
  const [changing, setChanging] = useState<{
    id: string;
    label: string;
    from: TaxCheckResult;
    to: TaxCheckResult;
  }>();
  const [why, setWhy] = useState('');
  const assign = (c: { id: string; label: string; note: string | null; result: TaxCheckResult }) =>
    setAssigning({
      ...blankIssue(detail.preparer?.userId),
      severity: c.result === 'ERROR' ? 'ERROR' : c.result === 'WARNING' ? 'MANUAL_WARNING' : 'INFO',
      note: c.note ? `${c.label}: ${c.note}` : c.label,
      checklistItemId: c.id,
    });
  const count = (r: TaxCheckResult) => items.filter((c) => c.result === r).length;
  const errors = count('ERROR');
  const shown = compact ? items.slice(0, 5) : items;
  return (
    <Panel
      title="Return Validation"
      icon={CheckCircle}
      testId="validation"
      action={
        <button
          type="button"
          className={smallButton}
          disabled={!items.length || errors > 0}
          onClick={() =>
            void act(
              () => api.taxReturnWorkspace.finalValidation(detail.id),
              'Final validation recorded.',
            )
          }
        >
          Run Final Validation
        </button>
      }
    >
      {q.isError ? (
        <p role="alert" className={quiet}>
          Validation is not available right now.
        </p>
      ) : (
        <>
          <div className="flex items-start gap-3">
            {errors ? (
              <XCircle aria-hidden weight="fill" className="size-8 shrink-0 text-danger" />
            ) : (
              <CheckCircle aria-hidden weight="fill" className="size-8 shrink-0 text-success" />
            )}
            <div>
              <p className={`font-semibold ${errors ? 'text-danger' : 'text-success'}`}>
                {!items.length
                  ? 'No validation checks yet'
                  : errors
                    ? `${errors} critical ${errors === 1 ? 'error' : 'errors'} found`
                    : 'No critical errors found'}
              </p>
              <p className="text-sm text-muted">
                {detail.finalValidatedAt
                  ? `Final validation by ${detail.finalValidatedBy?.name ?? 'a member'}, ${dateTimeText(detail.finalValidatedAt)}.`
                  : 'Final validation has not been run.'}
              </p>
            </div>
          </div>
          <ul className="grid grid-cols-3 gap-2" aria-label="Validation counts">
            {(
              [
                ['ERROR', 'Errors', 'bg-danger-soft text-danger', XCircle],
                ['WARNING', 'Warnings', 'bg-warning-soft text-warning', Warning],
                ['INFO', 'Informational', 'bg-info-soft text-info', Info],
              ] as const
            ).map(([r, label, tone, Glyph]) => (
              <li key={r} className={`flex items-center gap-2 rounded-lg px-3 py-2 ${tone}`}>
                <Glyph aria-hidden weight="fill" className="size-6" />
                <span className="flex flex-col leading-tight">
                  <span className="text-lg font-bold">{count(r)}</span>
                  <span className="text-sm">{label}</span>
                </span>
              </li>
            ))}
          </ul>
          {shown.length ? (
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Validation items</caption>
              <thead className="bg-table-head">
                <tr>
                  <th scope="col" className="px-2 py-1.5 font-medium">
                    Item
                  </th>
                  <th scope="col" className="px-2 py-1.5 font-medium">
                    Status
                  </th>
                  <th scope="col" className="px-2 py-1.5 font-medium">
                    Responsible
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((c) => (
                  <tr key={c.id} className="border-b border-divider" data-testid="validation-line">
                    <td className="px-2 py-1.5">
                      {c.label}
                      {c.note ? <span className="block text-xs text-muted">{c.note}</span> : null}
                    </td>
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      <span className="flex flex-wrap items-center gap-2">
                        <Badge
                          tone={CHECK[c.result].tone}
                          icon={c.result === 'VALID' ? CheckCircle : WarningCircle}
                        >
                          {CHECK[c.result].label}
                        </Badge>
                        {c.result === 'WARNING' ? (
                          c.acknowledgedAt ? (
                            <span className="text-xs text-muted">Acknowledged</span>
                          ) : (
                            <button
                              type="button"
                              className={textButton}
                              onClick={() =>
                                void act(
                                  () =>
                                    api.taxReturnWorkspace.updateChecklistItem(detail.id, c.id, {
                                      acknowledge: true,
                                    }),
                                  'Warning acknowledged.',
                                )
                              }
                            >
                              Acknowledge
                            </button>
                          )
                        ) : null}
                        {!compact ? (
                          <select
                            aria-label={`Result for ${c.label}`}
                            className="rounded border border-divider bg-surface px-1 text-xs"
                            value={c.result}
                            onChange={(e) => {
                              setWhy('');
                              setChanging({
                                id: c.id,
                                label: c.label,
                                from: c.result,
                                to: e.target.value as TaxCheckResult,
                              });
                            }}
                          >
                            {(['VALID', 'INFO', 'WARNING', 'ERROR'] as const).map((r) => (
                              <option key={r} value={r}>
                                {CHECK[r].label}
                              </option>
                            ))}
                          </select>
                        ) : null}
                      </span>
                    </td>
                    {/* F01b CR-6: a long version file name wraps, so 390 px never scrolls sideways. */}
                    <td
                      className="px-2 py-1.5 text-xs wrap-anywhere"
                      data-testid="validation-line-owner"
                    >
                      {(() => {
                        const issue = openIssueOf(c.id);
                        if (issue) {
                          return (
                            <span className="flex flex-col">
                              <span className="text-text">
                                {issue.responsible?.name ?? 'No one yet'}
                              </span>
                              <span className="text-muted">
                                {issue.draft
                                  ? `Version: ${issue.draft.fileName}`
                                  : 'Not tied to a version'}
                              </span>
                            </span>
                          );
                        }
                        return c.result === 'VALID' ? (
                          <span className="text-muted">—</span>
                        ) : (
                          <button
                            type="button"
                            className={textButton}
                            aria-label={`Assign ${c.label}`}
                            onClick={() => assign(c)}
                          >
                            Assign
                          </button>
                        );
                      })()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className={quiet}>Add the checks the reviewer runs on this return.</p>
          )}
          {/* TX-F20: a line marked Valid is the firm's check, never the provider's or IRS's. */}
          <p className="text-xs text-muted">
            Checks recorded by the firm; Valid is not a provider&apos;s or the IRS&apos;s
            validation.
          </p>
          <div className="flex flex-wrap justify-between gap-2">
            <button type="button" className={textButton} onClick={() => setAdding(true)}>
              + Add Validation Item
            </button>
            {compact && items.length > shown.length ? (
              <Link href={`/tax-returns/${detail.id}?tab=review`} className={textButton}>
                View All Validation Details →
              </Link>
            ) : null}
          </div>
        </>
      )}
      {adding ? (
        <AddCheckDialog
          returnId={detail.id}
          section="VALIDATION"
          onClose={() => setAdding(false)}
          onNotice={onNotice}
        />
      ) : null}
      {assigning ? (
        <Dialog
          title="Assign Validation Item"
          confirm="Assign"
          disabled={!assigning.note.trim()}
          onConfirm={() =>
            void act(
              () => api.taxReturnWorkspace.raiseIssue(detail.id, issueBody(assigning)),
              'Validation item assigned.',
            ).then((r) => {
              if (r) setAssigning(undefined);
            })
          }
          onClose={() => setAssigning(undefined)}
          testId="assign-validation-dialog"
        >
          <IssueFields returnId={detail.id} value={assigning} onChange={setAssigning} />
        </Dialog>
      ) : null}
      {!compact ? <ResolveRule /> : null}
      {changing ? (
        <Dialog
          title="Change the Result"
          subtitle={`${changing.label}: ${CHECK[changing.from].label} to ${CHECK[changing.to].label}`}
          confirm="Change Result"
          disabled={!why.trim()}
          onConfirm={() =>
            void act(
              () =>
                api.taxReturnWorkspace.updateChecklistItem(detail.id, changing.id, {
                  result: changing.to,
                  reason: why.trim(),
                }),
              'Validation item updated.',
            ).then((r) => {
              if (r) setChanging(undefined);
            })
          }
          onClose={() => setChanging(undefined)}
          testId="change-result-dialog"
        >
          <Textarea
            label="Reason (kept in the return's history)"
            value={why}
            maxLength={500}
            onChange={(e) => setWhy(e.target.value)}
          />
          {changing.from === 'ERROR' &&
          changing.to !== 'ERROR' &&
          pastReview(detail.workflowStatus) ? (
            <p role="note" className="rounded-lg bg-warning-soft p-2 text-sm text-heading">
              The return goes back to Ready for Review for the reviewer&apos;s approval.
            </p>
          ) : null}
        </Dialog>
      ) : null}
    </Panel>
  );
}

/** Adds a checklist line: a preparation or review step, or a validation check with its result. */
export function AddCheckDialog({
  returnId,
  section,
  onClose,
  onNotice,
}: {
  returnId: string;
  section: 'PREPARATION' | 'REVIEW' | 'VALIDATION';
  onClose: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const [label, setLabel] = useState('');
  const [result, setResult] = useState<TaxCheckResult>('VALID');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const done = await act(
      () =>
        api.taxReturnWorkspace.addChecklistItem(returnId, {
          section,
          label: label.trim(),
          ...(section === 'VALIDATION' ? { result } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        }),
      'Item added.',
    );
    setBusy(false);
    if (done) onClose();
  };
  return (
    <Dialog
      title={section === 'VALIDATION' ? 'Add Validation Item' : 'Add Checklist Item'}
      confirm="Add"
      busy={busy}
      disabled={!label.trim()}
      onConfirm={() => void save()}
      onClose={onClose}
      testId="add-check-dialog"
    >
      <Input
        label="Item"
        value={label}
        maxLength={200}
        onChange={(e) => setLabel(e.target.value)}
      />
      {section === 'VALIDATION' ? (
        <Select
          label="Result"
          value={result}
          onChange={(e) => setResult(e.target.value as TaxCheckResult)}
          options={(['VALID', 'INFO', 'WARNING', 'ERROR'] as const).map((r) => ({
            value: r,
            label: CHECK[r].label,
          }))}
        />
      ) : null}
      <Textarea
        label="Note (optional)"
        value={note}
        maxLength={1000}
        onChange={(e) => setNote(e.target.value)}
      />
    </Dialog>
  );
}

// ---------- Approvals ----------

const APPROVAL: Record<
  TaxApproval['status'],
  { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }
> = {
  PENDING: { label: 'Pending', tone: 'warning' },
  APPROVED: { label: 'Completed', tone: 'success' },
  RETURNED: { label: 'Returned to preparer', tone: 'danger' },
  INVALIDATED: { label: 'Reopened', tone: 'neutral' },
};

/** Required Approvals: each step, who approves it, and approve or return to the preparer. */
export function ApprovalsPanel({
  detail,
  onNotice,
}: {
  detail: TaxReturnDetail;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const members = useMembers();
  const q = usePart(detail.id, 'approvals', () => api.taxReturnWorkspace.approvals(detail.id));
  const [adding, setAdding] = useState(false);
  const [returning, setReturning] = useState<TaxApproval>();
  const [step, setStep] = useState('');
  const [assignee, setAssignee] = useState('');
  const [note, setNote] = useState('');
  // TX-F19: Return to Preparer with a new validation issue or the open ones.
  const [raise, setRaise] = useState(false);
  const [issue, setIssue] = useState<IssueDraft>(() => blankIssue());
  const [linked, setLinked] = useState<string[]>([]);
  const startReturn = (a: TaxApproval) => {
    setRaise(false);
    setIssue(blankIssue(detail.preparer?.userId));
    setLinked([]);
    setReturning(a);
  };
  return (
    <Panel
      title="Required Approvals"
      icon={CheckCircle}
      testId="approvals"
      action={
        <button type="button" className={textButton} onClick={() => setAdding(true)}>
          + Add Step
        </button>
      }
    >
      {q.isError ? (
        <p role="alert" className={quiet}>
          Approvals are not available right now.
        </p>
      ) : !q.data?.length ? (
        <p className={quiet}>{q.isPending ? 'Loading…' : 'No approval steps yet.'}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-divider rounded-lg border border-divider text-sm">
          {q.data.map((a) => (
            <li
              key={a.id}
              className="grid grid-cols-[1fr_auto] items-center gap-2 px-3 py-2 sm:grid-cols-[1fr_8rem_12rem]"
            >
              <span className="font-medium text-heading">{a.step}</span>
              <span className="hidden text-text sm:block">
                {a.assignedTo?.name ?? 'Anyone with approval'}
              </span>
              <span className="flex flex-col items-start gap-1">
                <Badge tone={APPROVAL[a.status].tone}>{APPROVAL[a.status].label}</Badge>
                {a.decidedAt ? (
                  <span className="text-xs text-muted">{dateTimeText(a.decidedAt)}</span>
                ) : null}
                {/* TX-F18: only the step's reviewer, or an Owner or Admin as the override. */}
                {a.status === 'PENDING' && !a.canDecide ? (
                  <span className="text-xs text-muted" data-testid="approval-waiting">
                    For {a.assignedTo?.name ?? detail.reviewer?.name ?? 'the reviewer'} to decide
                  </span>
                ) : null}
                {a.status === 'PENDING' && a.canDecide ? (
                  <span className="flex flex-wrap gap-x-3">
                    <button
                      type="button"
                      className={textButton}
                      onClick={() =>
                        void act(
                          () => api.taxReturnWorkspace.approve(detail.id, a.id),
                          `${a.step} approved.`,
                        )
                      }
                    >
                      Approve
                    </button>
                    <button type="button" className={textButton} onClick={() => startReturn(a)}>
                      Return to Preparer
                    </button>
                  </span>
                ) : null}
                {a.note ? <span className="text-xs text-text">“{a.note}”</span> : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <Dialog
          title="Add Approval Step"
          confirm="Add Step"
          disabled={!step.trim()}
          onConfirm={() =>
            void act(
              () =>
                api.taxReturnWorkspace.addApproval(detail.id, {
                  step: step.trim(),
                  assignedUserId: assignee || null,
                }),
              'Approval step added.',
            ).then((r) => {
              if (r) {
                setAdding(false);
                setStep('');
              }
            })
          }
          onClose={() => setAdding(false)}
          testId="add-approval-dialog"
        >
          <Input
            label="Step"
            placeholder="Final Review / Approval"
            value={step}
            maxLength={100}
            onChange={(e) => setStep(e.target.value)}
          />
          <Select
            label="Approver"
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
            options={[{ value: '', label: 'Anyone with approval' }, ...members]}
          />
        </Dialog>
      ) : null}
      {returning ? (
        <Dialog
          title="Return to Preparer"
          subtitle={returning.step}
          confirm="Return to Preparer"
          disabled={!note.trim() || (raise && !issue.note.trim())}
          onConfirm={() =>
            void act(
              () =>
                api.taxReturnWorkspace.returnToPreparer(detail.id, returning.id, {
                  note: note.trim(),
                  ...(raise ? { issue: issueBody(issue) } : {}),
                  ...(linked.length ? { issueIds: linked } : {}),
                }),
              'Returned to the preparer.',
            ).then((r) => {
              if (r) {
                setReturning(undefined);
                setNote('');
              }
            })
          }
          onClose={() => setReturning(undefined)}
          testId="return-dialog"
        >
          <Textarea
            label="Review note for the preparer"
            value={note}
            maxLength={2000}
            onChange={(e) => setNote(e.target.value)}
          />
          <ReturnIssueChoice
            returnId={detail.id}
            raise={raise}
            onRaise={setRaise}
            draft={issue}
            onDraft={setIssue}
            linked={linked}
            onLinked={setLinked}
          />
        </Dialog>
      ) : null}
    </Panel>
  );
}

// ---------- Client signatures (authorizations) ----------

const AUTH_STATUS: Record<
  string,
  { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'info' }
> = {
  NOT_SENT: { label: 'Not Sent', tone: 'neutral' },
  SIGNED: { label: 'Completed', tone: 'success' },
  COMPLETED: { label: 'Completed', tone: 'success' },
  DRAFT: { label: 'Draft', tone: 'neutral' },
  NEEDS_APPROVAL: { label: 'Needs Approval', tone: 'warning' },
  SENT: { label: 'Pending', tone: 'warning' },
  DELIVERED: { label: 'Pending', tone: 'warning' },
  VIEWED: { label: 'Viewed', tone: 'info' },
  PARTIALLY_SIGNED: { label: 'Partially Signed', tone: 'info' },
  DECLINED: { label: 'Declined', tone: 'danger' },
  EXPIRED: { label: 'Expired', tone: 'danger' },
  VOIDED: { label: 'Voided', tone: 'neutral' },
};
export const authLabel = (a: Pick<TaxAuthorization, 'kind' | 'jurisdiction'>) =>
  a.kind === 'FEDERAL_EFILE'
    ? 'Form 8879 – Federal e-file authorization'
    : a.kind === 'STATE_EFILE'
      ? `${a.jurisdiction} e-file authorization`
      : 'Client consent / engagement';

/** Review 2 (TX-F24): the rejection's corrective task, its owner and status, with Back here. */
function CorrectiveTask({ task }: { task: NonNullable<TaxFilingAttempt['correctiveTask']> }) {
  return (
    <span className="block text-xs text-text" data-testid="corrective-task">
      Corrective task:{' '}
      <OriginLink href={`/tasks/${task.id}`} className="font-medium text-link hover:underline">
        {task.title}
      </OriginLink>{' '}
      · {task.owner?.name ?? 'Unassigned'} · {task.status.replaceAll('_', ' ').toLowerCase()}
    </span>
  );
}

/**
 * Client Signatures: the authorizations the return needs (Form 8879, a state's, the consent),
 * sent through Firm Sign or signed on paper. An unsigned required one blocks Ready to File.
 */
export function SignaturesPanel({
  detail,
  onNotice,
}: {
  detail: TaxReturnDetail;
  onNotice: Notice;
}) {
  const q = usePart(detail.id, 'authorizations', () =>
    api.taxReturnWorkspace.authorizations(detail.id),
  );
  const [manage, setManage] = useState(false);
  const [link, setLink] = useState<TaxAuthorization>();
  const [wet, setWet] = useState<TaxAuthorization>();
  // F03db: a request made from here is the return's signature line from the start; View / Send
  // names the line when only one is still to be signed.
  const sendHref = (a?: TaxAuthorization) => {
    const q = new URLSearchParams({ clientId: detail.client.id, taxReturnId: detail.id });
    if (detail.engagement) q.set('engagementId', detail.engagement.id);
    if (a) {
      q.set('authorizationId', a.id);
    }
    return `/firm-sign/new?${q.toString()}`;
  };
  const open = (q.data ?? []).filter((a) => a.status !== 'SIGNED' && a.status !== 'COMPLETED');
  return (
    <Panel
      id="signatures"
      title="Client Signatures"
      icon={CheckCircle}
      testId="signatures"
      action={
        <span className="flex gap-2">
          <OriginLink
            href={sendHref(open.length === 1 ? open[0] : undefined)}
            className={smallButton}
          >
            View / Send
          </OriginLink>
          <button type="button" className={smallButton} onClick={() => setManage(true)}>
            Manage
          </button>
        </span>
      }
    >
      {q.isError ? (
        <p role="alert" className={quiet}>
          Signatures are not available right now.
        </p>
      ) : !q.data?.length ? (
        <p className={quiet}>
          {q.isPending
            ? 'Loading…'
            : 'No authorizations are required yet. Use Manage to add Form 8879.'}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-divider rounded-lg border border-divider text-sm">
          {q.data.map((a) => {
            const s = AUTH_STATUS[a.status] ?? AUTH_STATUS['NOT_SENT']!;
            return (
              <li
                key={a.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
              >
                <span className="flex flex-col">
                  <span className="text-heading">
                    {authLabel(a)}
                    {a.required ? '' : ' (if required)'}
                  </span>
                  {a.status !== 'SIGNED' && a.status !== 'COMPLETED' ? (
                    <span className="flex flex-wrap gap-x-3">
                      <OriginLink href={sendHref(a)} className={textButton}>
                        Send for signature
                      </OriginLink>
                      <button type="button" className={textButton} onClick={() => setLink(a)}>
                        Link Firm Sign request
                      </button>
                      <button type="button" className={textButton} onClick={() => setWet(a)}>
                        Signed on paper
                      </button>
                    </span>
                  ) : null}
                </span>
                <span className="flex flex-col items-end">
                  <Badge tone={s.tone} icon={s.tone === 'success' ? CheckCircle : WarningCircle}>
                    {s.label}
                  </Badge>
                  {a.signedOn ? (
                    <span className="text-xs text-muted">{dayText(a.signedOn)}</span>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {manage ? (
        <ManageAuthorizations
          detail={detail}
          current={q.data ?? []}
          onClose={() => setManage(false)}
          onNotice={onNotice}
        />
      ) : null}
      {link ? (
        <LinkRequestDialog
          detail={detail}
          auth={link}
          onClose={() => setLink(undefined)}
          onNotice={onNotice}
        />
      ) : null}
      {wet ? (
        <WetSignatureDialog
          detail={detail}
          auth={wet}
          onClose={() => setWet(undefined)}
          onNotice={onNotice}
        />
      ) : null}
    </Panel>
  );
}

function ManageAuthorizations({
  detail,
  current,
  onClose,
  onNotice,
}: {
  detail: TaxReturnDetail;
  current: TaxAuthorization[];
  onClose: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const has = (kind: TaxAuthorization['kind']) => current.some((a) => a.kind === kind);
  const [federal, setFederal] = useState(() => (current.length ? has('FEDERAL_EFILE') : true));
  const [consent, setConsent] = useState(() => has('CLIENT_CONSENT'));
  const [states, setStates] = useState(
    current
      .filter((a) => a.kind === 'STATE_EFILE')
      .map((a) => a.jurisdiction)
      .join(', '),
  );
  const list = states
    .split(/[\s,]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  const bad = list.some((s) => !/^[A-Z]{2}$/.test(s));
  const save = () =>
    void act(
      () =>
        api.taxReturnWorkspace.setAuthorizations(detail.id, {
          items: [
            ...(federal ? [{ kind: 'FEDERAL_EFILE' as const }] : []),
            ...list.map((j) => ({ kind: 'STATE_EFILE' as const, jurisdiction: j })),
            ...(consent ? [{ kind: 'CLIENT_CONSENT' as const }] : []),
          ],
        }),
      'Authorizations saved.',
    ).then((r) => r && onClose());
  return (
    <Dialog
      title="Required Authorizations"
      confirm="Save"
      disabled={bad}
      onConfirm={save}
      onClose={onClose}
      testId="manage-auth-dialog"
    >
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4"
          checked={federal}
          onChange={(e) => setFederal(e.target.checked)}
        />
        Form 8879 – Federal e-file authorization
      </label>
      <Input
        label="State authorizations (two-letter codes)"
        value={states}
        onChange={(e) => setStates(e.target.value)}
        {...(bad ? { error: 'Use two-letter state codes, separated by commas' } : {})}
      />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
        />
        Client consent / engagement
      </label>
    </Dialog>
  );
}

function LinkRequestDialog({
  detail,
  auth,
  onClose,
  onNotice,
}: {
  detail: TaxReturnDetail;
  auth: TaxAuthorization;
  onClose: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const requests = useApiQuery([...TR_KEY, 'esign', detail.client.id], () =>
    api.esign.list({ clientId: detail.client.id, limit: 50 }),
  );
  const [id, setId] = useState('');
  return (
    <Dialog
      title="Link Firm Sign Request"
      subtitle={authLabel(auth)}
      confirm="Link"
      disabled={!id}
      onConfirm={() =>
        void act(
          () =>
            api.taxReturnWorkspace.linkAuthorization(detail.id, auth.id, { esignRequestId: id }),
          'Signature request linked.',
        ).then((r) => r && onClose())
      }
      onClose={onClose}
      testId="link-auth-dialog"
    >
      <Select
        label="Signature request"
        value={id}
        onChange={(e) => setId(e.target.value)}
        options={[
          {
            value: '',
            label: requests.isPending
              ? 'Loading…'
              : requests.data?.items.length
                ? 'Choose a request'
                : 'This client has no signature requests',
          },
          ...(requests.data?.items ?? []).map((r) => ({
            value: r.id,
            label: `${r.title} (${r.status.toLowerCase().replace('_', ' ')})`,
          })),
        ]}
      />
      <OriginLink
        href={`/firm-sign/new?clientId=${detail.client.id}&taxReturnId=${detail.id}${detail.engagement ? `&engagementId=${detail.engagement.id}` : ''}`}
        className={textButton}
      >
        Send a new request with Firm Sign
      </OriginLink>
    </Dialog>
  );
}

function WetSignatureDialog({
  detail,
  auth,
  onClose,
  onNotice,
}: {
  detail: TaxReturnDetail;
  auth: TaxAuthorization;
  onClose: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const docs = useApiQuery([...TR_KEY, 'client-docs', detail.client.id], () =>
    api.documents.list(detail.client.id, { limit: 100 }),
  );
  const [signedOn, setSignedOn] = useState(today);
  const [doc, setDoc] = useState('');
  return (
    <Dialog
      title="Signed on Paper"
      subtitle={authLabel(auth)}
      confirm="Record Signature"
      disabled={!doc || !signedOn}
      onConfirm={() =>
        void act(
          () =>
            api.taxReturnWorkspace.wetSignature(detail.id, auth.id, { signedOn, documentId: doc }),
          'Signature recorded.',
        ).then((r) => r && onClose())
      }
      onClose={onClose}
      testId="wet-dialog"
    >
      <Input
        label="Signed on"
        type="date"
        max={today()}
        value={signedOn}
        onChange={(e) => setSignedOn(e.target.value)}
      />
      <Select
        label="Signed form (the scan in the client's documents)"
        value={doc}
        onChange={(e) => setDoc(e.target.value)}
        options={[
          { value: '', label: docs.isPending ? 'Loading…' : 'Choose the document' },
          ...(docs.data?.items ?? []).map((d) => ({ value: d.id, label: d.fileName })),
        ]}
      />
    </Dialog>
  );
}

// ---------- E-file and filing status ----------

const FILING_STATUS: Record<
  TaxReturnFiling['status'],
  { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'info' }
> = {
  NOT_FILED: { label: 'Not Transmitted', tone: 'neutral' },
  TRANSMITTED: { label: 'Transmitted', tone: 'info' },
  ACCEPTED: { label: 'Accepted', tone: 'success' },
  REJECTED: { label: 'Rejected', tone: 'danger' },
  PAPER_FILED: { label: 'Paper Filed', tone: 'success' },
};

/**
 * E-File & Filing Status: each jurisdiction's filing and its transmissions. Firmivra records
 * what the tax software or the agency confirmed; it never transmits. A rejected transmission
 * stays in the history when the return is sent again.
 */
export function EfilePanel({ detail, onNotice }: { detail: TaxReturnDetail; onNotice: Notice }) {
  const q = usePart(detail.id, 'filings', () => api.taxReturnWorkspace.filings(detail.id));
  const [record, setRecord] = useState<TaxReturnFiling>();
  const [answer, setAnswer] = useState<{ filing: TaxReturnFiling; attempt: TaxFilingAttempt }>();
  const [paper, setPaper] = useState<TaxReturnFiling>();
  const [manage, setManage] = useState(false);
  const filings = (q.data ?? []).filter((f) => f.required || f.attempts.length);
  // Review 2 (TX-F22): a rejected return is corrected and reviewed before it is sent again, so
  // Rejected and In Correction offer no transmission.
  const ready =
    detail.workflowStatus === 'READY_TO_FILE' || detail.workflowStatus === 'TRANSMITTED';
  const hasErrors =
    detail.blockers.includes('VALIDATION_ERRORS') ||
    detail.blockers.includes('VALIDATION_ISSUES_OPEN');
  // Review 3 F20/F25: what holds the filing, named, so staff know what to resolve.
  const issues = usePart(detail.id, 'issues', () => api.taxReturnWorkspace.issues(detail.id));
  const openErrors = (issues.data ?? []).filter((i) => i.severity === 'ERROR' && !i.resolvedAt);
  const holdReason = 'Resolve the open validation errors first (see the note above)';
  const sent = filings.some((f) => f.status !== 'NOT_FILED');
  const transmitted = ['TRANSMITTED', 'ACCEPTED', 'REJECTED', 'CLOSED'].includes(
    detail.workflowStatus,
  );
  const rejected = filings.filter((f) => f.status === 'REJECTED');
  const banner = rejected.length
    ? {
        tone: 'bg-danger-soft text-danger',
        title: 'Rejected',
        text: 'Correct the return and record the new transmission. The rejected attempt stays in the history.',
      }
    : !sent
      ? {
          tone: 'bg-danger-soft text-danger',
          title: 'Not yet transmitted',
          text: ready
            ? 'Ready to file: record the transmission from your tax software.'
            : 'Complete review and obtain client signatures before e-filing.',
        }
      : filings.every((f) => f.status === 'ACCEPTED' || f.status === 'PAPER_FILED')
        ? {
            tone: 'bg-success-soft text-success',
            title: 'Accepted',
            text: 'Every required filing is accepted or paper filed.',
          }
        : {
            tone: 'bg-info-soft text-info',
            title: 'Waiting for acknowledgment',
            text: 'Record the agency’s answer when the tax software shows it.',
          };
  return (
    <Panel
      id="efile"
      title="E-File & Filing Status"
      icon={PaperPlaneTilt}
      testId="efile"
      action={
        <span className="flex gap-2">
          {/* F25-J: opened only once the filings are in, so it never starts from a partial list. */}
          <button
            type="button"
            className={smallButton}
            disabled={!q.isSuccess}
            title={q.isSuccess ? undefined : 'Loading the jurisdictions…'}
            onClick={() => setManage(true)}
          >
            Jurisdictions
          </button>
          <Button
            {...(hasErrors ? { title: holdReason } : {})}
            disabled={
              hasErrors ||
              !ready ||
              !filings.some(
                (f) =>
                  f.filingMethod === 'EFILE' &&
                  f.status !== 'ACCEPTED' &&
                  f.status !== 'TRANSMITTED',
              )
            }
            onClick={() =>
              setRecord(
                filings.find(
                  (f) =>
                    f.filingMethod === 'EFILE' &&
                    (f.status === 'NOT_FILED' || f.status === 'REJECTED'),
                ),
              )
            }
          >
            <PaperPlaneTilt aria-hidden weight="fill" className="size-4" /> Record Transmission
          </Button>
        </span>
      }
    >
      <div className={`flex items-start gap-3 rounded-lg px-3 py-2 ${banner.tone}`} role="status">
        <WarningCircle aria-hidden weight="fill" className="size-7 shrink-0" />
        <span>
          <span className="block font-semibold">{banner.title}</span>
          <span className="text-sm text-text">{banner.text}</span>
        </span>
      </div>
      {hasErrors ? (
        <div
          className="mt-2 rounded-lg border border-danger bg-danger-soft px-3 py-2 text-sm"
          role="alert"
          data-testid="filing-on-hold"
        >
          <p className="font-semibold text-danger">
            Filing is on hold: no transmission, retransmission or paper filing can be recorded yet.
          </p>
          <ul className="mt-1 list-disc pl-5 text-text">
            {openErrors.map((i) => (
              <li key={i.id}>
                Open error: {i.note.length > 90 ? `${i.note.slice(0, 90)}…` : i.note}
                {i.responsible ? ` (${i.responsible.name} resolves it)` : ' (nobody assigned)'}
              </li>
            ))}
            {detail.blockers.includes('VALIDATION_ISSUES_OPEN') && !openErrors.length ? (
              <li>An open error in Validation Issues.</li>
            ) : null}
            {detail.blockers.includes('VALIDATION_ERRORS') ? (
              <li>A Final Validation line reads Error. Correct it or mark it Valid.</li>
            ) : null}
          </ul>
          <a
            className="mt-1 inline-block font-semibold text-link underline"
            href="#validation-issues"
          >
            Go to Validation Issues
          </a>
        </div>
      ) : null}
      {/* AU-F31 (#1264) on the return: the authority's answer, confirmed once for its tax year
          while Manual Event Confirmation is on. It records the fact; the status stays as it is. */}
      {transmitted ? (
        <div
          className="flex flex-wrap items-center gap-x-4 gap-y-2 empty:hidden"
          data-testid="confirm-outcome"
        >
          <ConfirmEventButton
            event="tax_return.accepted"
            module="TAX_RETURNS"
            recordId={detail.id}
            occurrence={String(detail.taxYear)}
            what="this return's acceptance"
            action="Confirm Accepted"
            done="Acceptance confirmed"
            offer={detail.workflowStatus !== 'REJECTED'}
          />
          <ConfirmEventButton
            event="tax_return.rejected"
            module="TAX_RETURNS"
            recordId={detail.id}
            occurrence={String(detail.taxYear)}
            what="this return's rejection"
            action="Confirm Rejected"
            done="Rejection confirmed"
            offer={detail.workflowStatus === 'TRANSMITTED' || detail.workflowStatus === 'REJECTED'}
          />
        </div>
      ) : null}
      {q.isError ? (
        <p role="alert" className={quiet}>
          Filings are not available right now.
        </p>
      ) : !filings.length ? (
        <p className={quiet}>
          {q.isPending ? 'Loading…' : 'No jurisdictions yet. Add the federal and state filings.'}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {filings.map((f) => {
            const last = f.attempts[0];
            const s = FILING_STATUS[f.status];
            return (
              <li
                key={f.id}
                className="rounded-lg border border-divider p-3 text-sm"
                data-testid={`filing-${f.jurisdiction}`}
              >
                <div className="grid gap-2 sm:grid-cols-2">
                  <p>
                    <span className="block font-semibold text-heading">
                      {jurisdiction(f.jurisdiction)} Status
                      {f.filingMethod === 'PAPER' ? ' (paper)' : ''}
                    </span>
                    <Badge tone={s.tone}>{s.label}</Badge>
                  </p>
                  <p>
                    <span className="block font-semibold text-heading">
                      {f.filingMethod === 'PAPER' ? 'Mailed On' : 'Date Transmitted'}
                    </span>
                    {last
                      ? dateTimeText(last.transmittedAt)
                      : f.paperFiledOn
                        ? dayText(f.paperFiledOn)
                        : '—'}
                  </p>
                  <p>
                    <span className="block font-semibold text-heading">
                      {f.filingMethod === 'PAPER' ? 'Mail Tracking Number' : 'Submission ID'}
                    </span>
                    <span className="wrap-anywhere">
                      {f.filingMethod === 'PAPER'
                        ? (f.mailTrackingNumber ?? '—')
                        : (last?.submissionId ?? '—')}
                    </span>
                  </p>
                  <p>
                    <span className="block font-semibold text-heading">Acknowledgment</span>
                    {last
                      ? last.ackStatus === 'PENDING'
                        ? 'Pending'
                        : `${last.ackStatus === 'ACCEPTED' ? 'Accepted' : 'Rejected'}${last.acknowledgedAt ? `, ${dateTimeText(last.acknowledgedAt)}` : ''}`
                      : '—'}
                  </p>
                </div>
                {last?.ackStatus === 'REJECTED' ? (
                  <p className="mt-2 rounded bg-danger-soft px-2 py-1 text-danger">
                    {last.rejectingAgency ? `${last.rejectingAgency} · ` : ''}
                    {last.rejectCode ? `${last.rejectCode}: ` : ''}
                    {last.rejectDescription ?? 'No description recorded.'}
                    {last.correctiveAction ? (
                      <span className="block text-text">Action: {last.correctiveAction}</span>
                    ) : null}
                    {last.correctiveTask ? <CorrectiveTask task={last.correctiveTask} /> : null}
                  </p>
                ) : null}
                <div className="mt-2 flex flex-wrap gap-3">
                  {f.filingMethod === 'EFILE' && last?.ackStatus === 'PENDING' ? (
                    <button
                      type="button"
                      className={textButton}
                      onClick={() => setAnswer({ filing: f, attempt: last })}
                    >
                      Record Acknowledgment
                    </button>
                  ) : null}
                  {f.filingMethod === 'EFILE' &&
                  ready &&
                  (!last || last.ackStatus === 'REJECTED') ? (
                    <button
                      type="button"
                      className={textButton}
                      disabled={hasErrors}
                      title={hasErrors ? holdReason : undefined}
                      onClick={() => setRecord(f)}
                    >
                      {last ? 'Record Retransmission' : 'Record Transmission'}
                    </button>
                  ) : null}
                  {f.filingMethod === 'PAPER' && !f.paperFiledOn ? (
                    <button
                      type="button"
                      className={textButton}
                      disabled={hasErrors}
                      title={hasErrors ? holdReason : undefined}
                      onClick={() => setPaper(f)}
                    >
                      Record Paper Filing
                    </button>
                  ) : null}
                </div>
                {f.attempts.length > 1 ? (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-muted">
                      Earlier attempts ({f.attempts.length - 1})
                    </summary>
                    {/* Review 2 (TX-F24): every earlier attempt keeps its full rejection. */}
                    <ul className="mt-1 flex flex-col gap-2" data-testid="earlier-attempts">
                      {f.attempts.slice(1).map((a) => (
                        <li key={a.id} className="flex flex-col gap-0.5 text-muted">
                          <span>
                            {a.submissionId} · {dateTimeText(a.transmittedAt)} ·{' '}
                            {a.ackStatus.toLowerCase()}
                            {a.acknowledgedAt ? `, ${dateTimeText(a.acknowledgedAt)}` : ''}
                            {a.rejectingAgency ? ` by ${a.rejectingAgency}` : ''}
                            {a.rejectCode ? ` (${a.rejectCode})` : ''}
                          </span>
                          {a.ackStatus === 'REJECTED' ? (
                            <span className="rounded bg-danger-soft px-2 py-1 text-text">
                              <span className="block wrap-anywhere whitespace-pre-wrap">
                                {a.rejectDescription ?? 'No description recorded.'}
                              </span>
                              <span className="block wrap-anywhere whitespace-pre-wrap">
                                Corrective action: {a.correctiveAction ?? 'None recorded.'}
                              </span>
                              {a.recordedBy ? (
                                <span className="block text-xs text-muted">
                                  Recorded by {a.recordedBy.name}
                                </span>
                              ) : null}
                              {a.correctiveTask ? <CorrectiveTask task={a.correctiveTask} /> : null}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <p className="flex items-start gap-2 rounded-lg bg-info-soft px-3 py-2 text-sm text-text">
        <Info aria-hidden weight="fill" className="size-5 shrink-0 text-info" />
        Firmivra records transmissions and acknowledgments from your tax software; it does not
        transmit returns itself. E-file is available after the required signatures and Ready to
        File.
      </p>
      {record ? (
        <AttemptDialog
          detail={detail}
          filing={record}
          onClose={() => setRecord(undefined)}
          onNotice={onNotice}
        />
      ) : null}
      {answer ? (
        <AckDialog
          detail={detail}
          attempt={answer.attempt}
          filing={answer.filing}
          onClose={() => setAnswer(undefined)}
          onNotice={onNotice}
        />
      ) : null}
      {paper ? (
        <PaperDialog
          detail={detail}
          filing={paper}
          onClose={() => setPaper(undefined)}
          onNotice={onNotice}
        />
      ) : null}
      {manage && q.isSuccess ? (
        <JurisdictionsDialog
          detail={detail}
          current={q.data}
          onClose={() => setManage(false)}
          onNotice={onNotice}
        />
      ) : null}
    </Panel>
  );
}

function AttemptDialog({
  detail,
  filing,
  onClose,
  onNotice,
}: {
  detail: TaxReturnDetail;
  filing: TaxReturnFiling;
  onClose: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const [submissionId, setSubmissionId] = useState('');
  const [at, setAt] = useState(nowLocal);
  const [future, setFuture] = useState(false);
  return (
    <Dialog
      title={filing.attempts.length ? 'Record Retransmission' : 'Record Transmission'}
      subtitle={`${jurisdiction(filing.jurisdiction)} return, as your tax software transmitted it`}
      confirm="Record"
      disabled={!submissionId.trim() || !at || future}
      onConfirm={() =>
        void act(
          () =>
            api.taxReturnWorkspace.recordAttempt(detail.id, filing.id, {
              submissionId: submissionId.trim(),
              transmittedAt: toIso(at),
            }),
          'Transmission recorded.',
        ).then((r) => r && onClose())
      }
      onClose={onClose}
      testId="attempt-dialog"
    >
      <Input
        label="Submission ID"
        value={submissionId}
        maxLength={50}
        onChange={(e) => setSubmissionId(e.target.value)}
      />
      <Input
        label="Transmitted at"
        type="datetime-local"
        value={at}
        onChange={(e) => {
          setAt(e.target.value);
          setFuture(new Date(e.target.value).getTime() > Date.now() + 60_000);
        }}
        {...(future ? { error: 'Not in the future' } : {})}
      />
    </Dialog>
  );
}

function AckDialog({
  detail,
  filing,
  attempt,
  onClose,
  onNotice,
}: {
  detail: TaxReturnDetail;
  filing: TaxReturnFiling;
  attempt: TaxFilingAttempt;
  onClose: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const [result, setResult] = useState<'ACCEPTED' | 'REJECTED'>('ACCEPTED');
  const [at, setAt] = useState(nowLocal);
  const rejection = useRejection(filing);
  return (
    <Dialog
      title="Record Acknowledgment"
      subtitle={`${jurisdiction(filing.jurisdiction)} · ${attempt.submissionId}`}
      confirm="Record"
      disabled={!at || (result === 'REJECTED' && !rejection.complete)}
      onConfirm={() =>
        void act(
          () =>
            api.taxReturnWorkspace.updateAttempt(
              detail.id,
              attempt.id,
              result === 'ACCEPTED'
                ? { ackStatus: 'ACCEPTED', acknowledgedAt: toIso(at) }
                : rejection.body(toIso(at)),
            ),
          'Acknowledgment recorded.',
        ).then((r) => r && onClose())
      }
      onClose={onClose}
      testId="ack-dialog"
    >
      <Select
        label="Answer"
        value={result}
        onChange={(e) => setResult(e.target.value as 'ACCEPTED' | 'REJECTED')}
        options={[
          { value: 'ACCEPTED', label: 'Accepted' },
          { value: 'REJECTED', label: 'Rejected' },
        ]}
      />
      <Input
        label="Acknowledged at"
        type="datetime-local"
        value={at}
        onChange={(e) => setAt(e.target.value)}
      />
      {result === 'REJECTED' ? <RejectionFields {...rejection} /> : null}
    </Dialog>
  );
}

function PaperDialog({
  detail,
  filing,
  onClose,
  onNotice,
}: {
  detail: TaxReturnDetail;
  filing: TaxReturnFiling;
  onClose: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  // TX-F26: the date it was actually mailed, entered by staff; never today by default.
  const [on, setOn] = useState('');
  const [tracking, setTracking] = useState('');
  return (
    <Dialog
      title="Record Paper Filing"
      subtitle={`${jurisdiction(filing.jurisdiction)} return (never shown as e-filed)`}
      confirm="Record"
      disabled={!on || !tracking.trim()}
      onConfirm={() =>
        void act(
          () =>
            api.taxReturnWorkspace.paperFiled(detail.id, filing.id, {
              paperFiledOn: on,
              mailTrackingNumber: tracking.trim(),
            }),
          'Paper filing recorded.',
        ).then((r) => r && onClose())
      }
      onClose={onClose}
      testId="paper-dialog"
    >
      <Input
        label="Date mailed *"
        type="date"
        max={today()}
        value={on}
        required
        hint="The day the return was actually mailed."
        onChange={(e) => setOn(e.target.value)}
      />
      <Input
        label="Mail Tracking Number"
        value={tracking}
        maxLength={100}
        onChange={(e) => setTracking(e.target.value)}
      />
      <p className="-mt-2 text-xs text-muted">
        Required for a mailed return. Tracking shows it was sent; it does not prove delivery or the
        agency&apos;s acceptance.
      </p>
    </Dialog>
  );
}

function JurisdictionsDialog({
  detail,
  current,
  onClose,
  onNotice,
}: {
  detail: TaxReturnDetail;
  current: TaxReturnFiling[];
  onClose: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const [rows, setRows] = useState(
    current.length
      ? current.map((f) => ({
          jurisdiction: f.jurisdiction,
          filingMethod: f.filingMethod,
          required: f.required,
          locked: f.attempts.length > 0,
        }))
      : [{ jurisdiction: 'US', filingMethod: 'EFILE' as const, required: true, locked: false }],
  );
  const [state, setState] = useState('');
  const set = (i: number, patch: Partial<(typeof rows)[number]>) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Dialog
      title="Filing Jurisdictions"
      subtitle="Each jurisdiction is tracked on its own"
      confirm="Save"
      disabled={!rows.length}
      onConfirm={() =>
        void act(
          () =>
            api.taxReturnWorkspace.setFilings(detail.id, {
              filings: rows.map(({ jurisdiction: j, filingMethod, required }) => ({
                jurisdiction: j,
                filingMethod,
                required,
              })),
            }),
          'Jurisdictions saved.',
        ).then((r) => r && onClose())
      }
      onClose={onClose}
      testId="jurisdictions-dialog"
    >
      <ul className="flex flex-col gap-2 text-sm">
        {rows.map((r, i) => (
          <li key={r.jurisdiction} className="flex flex-wrap items-center gap-3">
            <span className="w-16 font-medium">{jurisdiction(r.jurisdiction)}</span>
            <select
              aria-label={`${jurisdiction(r.jurisdiction)} filing method`}
              disabled={r.locked}
              className="rounded border border-divider bg-surface px-2 py-1"
              value={r.filingMethod}
              onChange={(e) => set(i, { filingMethod: e.target.value as 'EFILE' | 'PAPER' })}
            >
              <option value="EFILE">E-file</option>
              <option value="PAPER">Paper</option>
            </select>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                className="size-4"
                checked={r.required}
                onChange={(e) => set(i, { required: e.target.checked })}
              />
              Required
            </label>
            {!r.locked ? (
              <button
                type="button"
                className={textButton}
                onClick={() => setRows(rows.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="flex items-end gap-2">
        <div className="w-32">
          <Input
            label="Add a state"
            maxLength={2}
            value={state}
            onChange={(e) => setState(e.target.value.toUpperCase())}
          />
        </div>
        <button
          type="button"
          className={smallButton}
          disabled={!/^[A-Z]{2}$/.test(state) || rows.some((r) => r.jurisdiction === state)}
          onClick={() => {
            setRows([
              ...rows,
              { jurisdiction: state, filingMethod: 'EFILE', required: true, locked: false },
            ]);
            setState('');
          }}
        >
          <Plus aria-hidden weight="bold" className="size-4" /> Add
        </button>
      </div>
    </Dialog>
  );
}

// ---------- Federal & state summary ----------

/** Federal & State Summary: the refund or amount due per jurisdiction, estimated until final. */
export function SummaryPanel({ detail, onNotice }: { detail: TaxReturnDetail; onNotice: Notice }) {
  const q = usePart(detail.id, 'filings', () => api.taxReturnWorkspace.filings(detail.id));
  const [edit, setEdit] = useState<TaxReturnFiling>();
  const [history, setHistory] = useState<TaxReturnFiling>();
  const filings = (q.data ?? []).filter((f) => f.required || f.attempts.length);
  return (
    <Panel title="Federal & State Summary" testId="summary">
      {q.isError ? (
        <p role="alert" className={quiet}>
          The summary is not available right now.
        </p>
      ) : !filings.length ? (
        <p className={quiet}>{q.isPending ? 'Loading…' : 'No jurisdictions yet.'}</p>
      ) : (
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Refund or amount due by jurisdiction</caption>
          <thead className="bg-table-head">
            <tr>
              {['Type', 'Amount', 'Status'].map((h) => (
                <th key={h} scope="col" className="px-2 py-1.5 font-medium">
                  {h}
                </th>
              ))}
              <th scope="col" className="px-2 py-1.5">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {filings.map((f) => {
              const due = (f.amountDueCents ?? 0) > 0;
              return (
                <tr key={f.id} className="border-b border-divider">
                  <th scope="row" className="px-2 py-1.5 font-normal">
                    {jurisdiction(f.jurisdiction)} {due ? 'Amount Due' : 'Refund'}
                  </th>
                  <td className="px-2 py-1.5 font-bold text-heading">
                    {money(due ? f.amountDueCents : f.refundCents)}
                  </td>
                  <td className="px-2 py-1.5">
                    {f.amountStatus ? (
                      <Badge
                        tone={f.amountStatus === 'FINAL' ? 'success' : 'info'}
                        icon={CheckCircle}
                      >
                        {f.amountStatus === 'FINAL' ? 'Final' : 'Estimated'}
                      </Badge>
                    ) : (
                      '—'
                    )}
                    {f.amountSource ? (
                      <span className="mt-0.5 block text-xs text-muted">
                        {AMOUNT_SOURCE_LABEL[f.amountSource]}
                        {f.amountVersion ? ` · v${f.amountVersion}` : ''}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <button
                      type="button"
                      className={textButton}
                      aria-label={`${f.amountStatus ? 'Edit' : 'Add'} the ${jurisdiction(f.jurisdiction)} amount`}
                      onClick={() => setEdit(f)}
                    >
                      {f.amountStatus ? 'Edit' : 'Add Amount'}
                    </button>
                    {f.amountVersion ? (
                      <button
                        type="button"
                        className={`${textButton} ml-3`}
                        aria-label={`History of the ${jurisdiction(f.jurisdiction)} amount`}
                        onClick={() => setHistory(f)}
                      >
                        History
                      </button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="text-xs text-muted">
        Amounts are recorded by staff from the tax software or the agency&apos;s notice; Firmivra
        does not calculate them. An estimate is not guaranteed.
      </p>
      {edit ? (
        <AmountDialog
          detail={detail}
          filing={edit}
          onClose={() => setEdit(undefined)}
          onNotice={onNotice}
        />
      ) : null}
      {history ? (
        <AmountHistoryDialog
          detail={detail}
          filing={history}
          onClose={() => setHistory(undefined)}
        />
      ) : null}
    </Panel>
  );
}

const AMOUNT_SOURCE_LABEL: Record<TaxAmountSource, string> = {
  TAX_SOFTWARE: 'Tax software',
  AGENCY_NOTICE: 'Agency notice',
  STAFF_ESTIMATE: 'Staff estimate',
};

/**
 * Add or Edit Amount (Octavia's TX-F28, F29): a refund or an amount due, never a signed number,
 * estimated or final, and where it came from. Each change is a new version; clearing the amount
 * clears it all. The audit log keeps every version.
 */
function AmountDialog({
  detail,
  filing,
  onClose,
  onNotice,
}: {
  detail: TaxReturnDetail;
  filing: TaxReturnFiling;
  onClose: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const [kind, setKind] = useState((filing.amountDueCents ?? 0) > 0 ? 'due' : 'refund');
  const start = (filing.amountDueCents ?? 0) > 0 ? filing.amountDueCents : filing.refundCents;
  const [amount, setAmount] = useState(start === null ? '' : String(start / 100));
  const [status, setStatus] = useState(filing.amountStatus ?? 'ESTIMATED');
  const [source, setSource] = useState<TaxAmountSource | ''>(filing.amountSource ?? '');
  // Review 3 F29: read as the firm keeps amounts; Save sends what was typed and the API rounds.
  const typed = readAmount(amount, detail.amountRounding);
  const cents = typed.cents;
  const bad = typed.error !== null;
  return (
    <Dialog
      title={`${filing.amountStatus ? 'Edit' : 'Add'} ${jurisdiction(filing.jurisdiction)} Amount`}
      {...(filing.amountVersion ? { subtitle: `Now version ${filing.amountVersion}` } : {})}
      confirm="Save"
      disabled={bad || (cents !== null && !source)}
      onConfirm={() =>
        void act(
          () =>
            api.taxReturnWorkspace.updateFiling(detail.id, filing.id, {
              refundCents: kind === 'refund' ? cents : null,
              amountDueCents: kind === 'due' ? cents : null,
              amountStatus: cents === null ? null : status,
              amountSource: cents === null || !source ? null : source,
            }),
          'Amount saved.',
        ).then((r) => r && onClose())
      }
      onClose={onClose}
      testId="amount-dialog"
    >
      <Select
        label="Refund or amount due"
        value={kind}
        onChange={(e) => setKind(e.target.value)}
        options={[
          { value: 'refund', label: 'Refund' },
          { value: 'due', label: 'Amount due' },
        ]}
      />
      <Input
        label="Amount ($)"
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        {...(typed.error ? { error: typed.error } : {})}
      />
      <p className="-mt-2 text-xs text-muted" data-testid="amount-rounding">
        {roundingHint(detail.amountRounding)}
        {typed.saves !== null && typed.saves !== typed.cents
          ? ` Saved as $${(typed.saves / 100).toLocaleString('en-US')}.`
          : ''}
      </p>
      <Select
        label="Status"
        value={status}
        onChange={(e) => setStatus(e.target.value as 'ESTIMATED' | 'FINAL')}
        options={[
          { value: 'ESTIMATED', label: 'Estimated' },
          { value: 'FINAL', label: 'Final' },
        ]}
      />
      <Select
        label="Source"
        value={source}
        onChange={(e) => setSource(e.target.value as TaxAmountSource | '')}
        options={[
          { value: '', label: 'Where the amount came from' },
          ...Object.entries(AMOUNT_SOURCE_LABEL).map(([value, label]) => ({ value, label })),
        ]}
      />
      <p className="-mt-2 text-xs text-muted">Leave the amount empty to clear it.</p>
      {filing.amountStatus ? (
        // Review 2 (amount history): what is saved now beside what Save would keep.
        <div className="grid grid-cols-2 gap-2 text-sm" data-testid="amount-compare">
          <AmountCard
            title={`Now (v${filing.amountVersion ?? '?'})`}
            cents={start}
            due={(filing.amountDueCents ?? 0) > 0}
            status={filing.amountStatus}
            source={filing.amountSource}
          />
          <AmountCard
            title="New"
            cents={bad ? null : typed.saves}
            due={kind === 'due'}
            status={cents === null ? null : status}
            source={source || null}
            changedFrom={bad ? undefined : start}
          />
        </div>
      ) : null}
    </Dialog>
  );
}

/** One side of the comparison: the amount, refund or due, its status and source. */
function AmountCard({
  title,
  cents,
  due,
  status,
  source,
  changedFrom,
}: {
  title: string;
  cents: number | null;
  due: boolean;
  status: 'ESTIMATED' | 'FINAL' | null;
  source: TaxAmountSource | null;
  /** The saved amount, to show the difference on the new side. */
  changedFrom?: number | null;
}) {
  const diff =
    changedFrom !== undefined && changedFrom !== null && cents !== null
      ? cents - changedFrom
      : null;
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-divider p-2">
      <span className="text-xs font-semibold text-muted">{title}</span>
      <span className="font-bold text-heading">
        {cents === null ? 'Cleared' : `${money(cents)} ${due ? 'due' : 'refund'}`}
      </span>
      {status ? (
        <span className="text-xs text-muted">
          {status === 'FINAL' ? 'Final' : 'Estimated'}
          {source ? ` · ${AMOUNT_SOURCE_LABEL[source]}` : ''}
        </span>
      ) : null}
      {diff ? (
        <span className={`text-xs font-semibold ${diff > 0 ? 'text-success' : 'text-danger'}`}>
          {diff > 0 ? '+' : '−'}
          {money(Math.abs(diff))}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Review 2 (amount history): each saved version of a jurisdiction's amount, newest first, each
 * beside the one before it (the change), with where it came from, who and when.
 */
function AmountHistoryDialog({
  detail,
  filing,
  onClose,
}: {
  detail: TaxReturnDetail;
  filing: TaxReturnFiling;
  onClose: () => void;
}) {
  const q = usePart(detail.id, `amount-history-${filing.id}`, () =>
    api.taxReturnWorkspace.amountHistory(detail.id, filing.id),
  );
  const rows = q.data ?? [];
  const value = (r: (typeof rows)[number]) => r.amountDueCents ?? r.refundCents;
  const words = (r: (typeof rows)[number]) =>
    value(r) === null
      ? 'Cleared'
      : `${money(value(r)!)} ${(r.amountDueCents ?? 0) > 0 ? 'due' : 'refund'}`;
  return (
    <Dialog
      title={`${jurisdiction(filing.jurisdiction)} Amount History`}
      confirm="Close"
      onConfirm={onClose}
      onClose={onClose}
      testId="amount-history"
    >
      {q.isError ? (
        <p role="alert" className={quiet}>
          The history is not available right now.
        </p>
      ) : q.isPending ? (
        <p className={quiet}>Loading…</p>
      ) : rows.length === 0 ? (
        <p className={quiet}>No amount saved yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Amount versions, newest first</caption>
            <thead className="bg-table-head">
              <tr>
                {['Version', 'Before', 'After', 'Status', 'By'].map((h) => (
                  <th key={h} scope="col" className="px-2 py-1.5 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const before = rows[i + 1];
                return (
                  <tr
                    key={`${r.at}-${i}`}
                    className="border-b border-divider"
                    data-testid="amount-version"
                  >
                    <td className="px-2 py-1.5">{r.version ? `v${r.version}` : '—'}</td>
                    <td className="px-2 py-1.5 text-muted">{before ? words(before) : '—'}</td>
                    <td className="px-2 py-1.5 font-semibold text-heading">{words(r)}</td>
                    <td className="px-2 py-1.5 text-xs">
                      {r.amountStatus === 'FINAL' ? 'Final' : r.amountStatus ? 'Estimated' : '—'}
                      {r.amountSource ? ` · ${AMOUNT_SOURCE_LABEL[r.amountSource]}` : ''}
                    </td>
                    <td className="px-2 py-1.5 text-xs text-muted">
                      {r.by?.name ?? 'A member'}, {dateTimeText(r.at)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
}

// ---------- Next steps ----------

/** Next Steps: what still stands between the return and its next stage, from the API's blockers. */
export function NextSteps({ detail }: { detail: TaxReturnDetail }) {
  // A step is done only when there is something there that is done: no authorization or
  // approval set up yet is not "signed" or "approved".
  const auths = usePart(detail.id, 'authorizations', () =>
    api.taxReturnWorkspace.authorizations(detail.id),
  );
  const approvals = usePart(detail.id, 'approvals', () =>
    api.taxReturnWorkspace.approvals(detail.id),
  );
  const steps: { label: string; done: boolean }[] = [
    {
      label: 'Obtain client signatures (Form 8879)',
      done:
        (auths.data ?? []).some((a) => a.required) &&
        !detail.blockers.includes('AUTHORIZATION_UNSIGNED'),
    },
    {
      label: 'Complete final validation',
      done:
        !!detail.finalValidatedAt &&
        !detail.blockers.some(
          (b) => b.startsWith('VALIDATION') || b === 'WARNINGS_NOT_ACKNOWLEDGED',
        ),
    },
    {
      label: 'Complete the required approvals',
      done:
        (approvals.data ?? []).length > 0 &&
        !detail.blockers.includes('APPROVAL_PENDING') &&
        !detail.blockers.includes('APPROVAL_RETURNED'),
    },
    {
      label: 'Mark as Ready to File',
      done: ['READY_TO_FILE', 'TRANSMITTED', 'ACCEPTED', 'REJECTED', 'CLOSED'].includes(
        detail.workflowStatus,
      ),
    },
    {
      label: 'Transmit to the IRS and state',
      done: ['TRANSMITTED', 'ACCEPTED', 'CLOSED'].includes(detail.workflowStatus),
    },
    {
      label: 'Monitor acknowledgments',
      done: ['ACCEPTED', 'CLOSED'].includes(detail.workflowStatus),
    },
  ];
  const extra = detail.blockers.filter(
    (b) =>
      b === 'ORIGINAL_NOT_FILED' ||
      b === 'NO_FILING_TRANSMITTED' ||
      b === 'FILINGS_NOT_ACCEPTED' ||
      b === 'VALIDATION_ISSUES_OPEN' ||
      // Review 2 (TX-F20): an Error line blocks every filing record, also after Ready to File.
      b === 'VALIDATION_ERRORS',
  );
  return (
    <Panel title="Next Steps" testId="next-steps">
      <ul className="flex flex-col gap-1.5 text-sm">
        {steps.map((s) => (
          <li key={s.label} className="flex items-center gap-2">
            <input
              type="checkbox"
              readOnly
              checked={s.done}
              aria-label={s.label}
              className="size-4"
            />
            <span className={s.done ? 'text-muted line-through' : 'text-text'}>{s.label}</span>
          </li>
        ))}
        {extra.map((b) => (
          <li key={b} className="flex items-center gap-2 text-danger">
            <WarningCircle aria-hidden weight="fill" className="size-4" />
            {BLOCKER_LABEL[b]}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
