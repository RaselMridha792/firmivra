'use client';

import type { TaxPlanClientView, TaxPlanDetail } from '@firmivra/types';
import { Badge, Textarea } from '@firmivra/ui';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { stepHref } from './plan-progress';
import { rememberPosition } from './plan-steps';
import { Disclaimer } from './tp-shell';
import {
  CATEGORY_LABEL,
  CLIENT_NOTE_MAX,
  TP_KEY,
  linkBtn,
  money,
  outlined,
  quiet,
  useWhen,
} from './tp-shared';

/** The note for the client being written, and the plan's note when the writing began. */
export type NoteDraft = { text: string; from: string | null };
export const noteOf = (text: string | null | undefined) => text?.trim() || null;

/** What the client is given if the plan is sent as it stands (the PDF and the portal show it). */
const useClientView = (plan: TaxPlanDetail) =>
  useApiQuery([...TP_KEY, 'client-view', plan.id, plan.etag], () =>
    api.taxPlanning.clientView(plan.id),
  );

/** The note, the strategies, the projected savings, the shared files and the disclaimer. */
function ClientContent({ v, files }: { v: TaxPlanClientView; files: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div>
        <h4 className="mb-1 font-semibold text-heading">A note from the firm</h4>
        {v.clientNotes ? (
          <p className="whitespace-pre-wrap text-text" data-testid="client-plan-note-text">
            {v.clientNotes}
          </p>
        ) : (
          <p className="text-muted">No note is written for the client.</p>
        )}
      </div>
      <div>
        <h4 className="mb-1 font-semibold text-heading">Strategies</h4>
        {v.strategies.length === 0 ? (
          <p className="text-muted">No strategy is selected yet.</p>
        ) : (
          <ul data-testid="client-plan-strategies">
            {v.strategies.map((s) => (
              <li
                key={s.name}
                className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-t border-divider py-1.5 first:border-t-0"
              >
                <span className="w-full min-w-0 break-words font-medium text-heading sm:w-auto sm:flex-1">
                  {s.name}
                </span>
                <span className="text-muted">{CATEGORY_LABEL[s.category] ?? s.category}</span>
                <span className="text-text">
                  {s.estimatedSavingsCents === null
                    ? 'Not estimated'
                    : `Estimated savings ${money(s.estimatedSavingsCents)}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="font-semibold text-heading" data-testid="client-plan-total">
        Projected savings:{' '}
        {v.projectedSavingsCents === null ? 'N/A' : `${money(v.projectedSavingsCents)} (estimated)`}
      </p>
      <div data-testid="client-plan-files">
        <h4 className="mb-1 font-semibold text-heading">Files shared with the client</h4>
        {files}
      </div>
      <Disclaimer text={v.disclaimer} />
    </div>
  );
}

/** Preview as Client (in Edit Planning): the same content, read-only, nothing for staff in it. */
export function ClientPreview({ plan }: { plan: TaxPlanDetail }) {
  const view = useClientView(plan);
  const v = view.data;
  return (
    <div data-testid="client-preview" className="flex flex-col gap-4">
      <p className="text-sm text-muted" data-testid="read-only-note">
        Read-only: the plan as the client is given it when it is sent. Staff notes are not shown.
      </p>
      {view.isError ? (
        <p role="alert" className={quiet}>
          The client plan could not be loaded. Close this and try again.
        </p>
      ) : !v ? (
        <p className={quiet}>Loading the client plan…</p>
      ) : (
        <>
          <div>
            <h2
              className="font-display text-2xl font-bold text-heading"
              data-testid="preview-title"
            >
              {v.planName}
            </h2>
            <p className="text-sm text-muted">
              {v.clientName} · {v.planYear}
            </p>
          </div>
          <ClientContent
            v={v}
            files={
              v.documents.length === 0 ? (
                <p className="text-muted">No file is shared with the client.</p>
              ) : (
                <ul>
                  {v.documents.map((d) => (
                    <li
                      key={d.documentId}
                      className="break-words border-t border-divider py-1.5 text-heading first:border-t-0"
                      data-testid="preview-file"
                    >
                      {d.fileName}
                    </li>
                  ))}
                </ul>
              )
            }
          />
        </>
      )}
    </div>
  );
}

/**
 * Tax Planning Review 3 R04: the Client Plan, next to the Internal Work. Exactly what the client
 * is given if the plan is sent as it stands (the same content the PDF and the portal show): the
 * note written for them, the strategies with their estimates, the projected savings, the
 * disclaimer and the files staff shared. It also says what the client has now, and what never
 * leaves the firm. The note for the client is written here.
 */
export function ClientPlan({
  plan,
  note,
  noteChanged,
  noteClash,
  onNote,
  onKeepNote,
  onDropNote,
  saveNote,
}: {
  plan: TaxPlanDetail;
  /** The note as it is being written: kept by the editor, so a tab or another save keeps it. */
  note: string;
  noteChanged: boolean;
  /** Someone else changed the plan's note since the writing began. */
  noteClash: boolean;
  onNote: (note: string) => void;
  /** Keeps what is written here, to be saved over the other note. */
  onKeepNote: () => void;
  /** Back to the plan's own note. */
  onDropNote: () => void;
  saveNote: () => Promise<boolean>;
}) {
  const when = useWhen();
  const view = useClientView(plan);
  const [saving, setSaving] = useState(false);
  const v = view.data;
  const withClient = new Set(v?.sent?.documents.map((d) => d.documentId) ?? []);
  const unshared = plan.documents.filter((d) => !d.sharedWithClient || d.newerVersion).length;
  return (
    <div className="flex flex-col gap-4" data-testid="client-plan">
      <p
        className="rounded-lg bg-info-soft px-3 py-2 text-sm text-text"
        role="status"
        data-testid="client-plan-sent"
      >
        {view.isError
          ? 'What the client has now could not be loaded.'
          : !v
            ? 'Loading what the client has now…'
            : v.sent === null
              ? 'Not sent yet. The client sees nothing of this plan until you send it.'
              : v.sent.changedSince
                ? `The client has version ${v.sent.version}, sent ${when(v.sent.sentAt)}. What is shown here has changed since then: it reaches the client with the next version you send.`
                : `The client has version ${v.sent.version}, sent ${when(v.sent.sentAt)}. It matches what is shown here.`}
      </p>

      <div data-testid="client-plan-note">
        <Textarea
          label="Note for the client"
          hint="Shown to the client at the top of the plan and on its PDF. Internal notes are never shown."
          rows={3}
          maxLength={CLIENT_NOTE_MAX}
          value={note}
          disabled={!plan.canEdit || saving}
          placeholder="Write a short note for the client…"
          onChange={(e) => onNote(e.target.value)}
        />
        {plan.canEdit && noteClash ? (
          <div
            role="alert"
            className="mt-2 flex flex-col gap-2 rounded-lg bg-warning-soft p-3 text-sm text-warning"
            data-testid="client-note-clash"
          >
            <p>
              Someone else changed the note while you were writing. What you wrote is still here.{' '}
              {plan.clientNotes ? (
                <>
                  Their note: <q className="whitespace-pre-wrap">{plan.clientNotes}</q>
                </>
              ) : (
                'They removed the note.'
              )}
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={outlined} onClick={onDropNote}>
                Load their note
              </button>
              <button type="button" className={outlined} onClick={onKeepNote}>
                Keep mine
              </button>
            </div>
          </div>
        ) : null}
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button
            type="button"
            className={outlined}
            disabled={!plan.canEdit || saving || !noteChanged || noteClash}
            data-testid="client-note-save"
            onClick={async () => {
              setSaving(true);
              await saveNote();
              setSaving(false);
            }}
          >
            {saving ? 'Saving…' : 'Save Note'}
          </button>
          {plan.canEdit ? null : (
            <span className="text-sm text-muted" data-testid="client-note-locked">
              The plan&apos;s content is locked in this status. Revise the plan to change the note.
            </span>
          )}
          {!plan.canEdit && noteChanged ? (
            <span className="text-sm text-warning" data-testid="client-note-unsaved">
              What is written above was not saved and is not in this version.{' '}
              <button type="button" className={linkBtn} onClick={onDropNote}>
                Discard it
              </button>
            </span>
          ) : null}
        </div>
      </div>

      <div
        className="rounded-xl border border-divider bg-surface p-4"
        aria-label="What the client is given"
        role="group"
        data-testid="client-plan-preview"
      >
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="font-display text-lg font-bold text-heading">
              {v?.planName ?? plan.name}
            </h3>
            <p className="text-sm text-muted">
              {plan.planYear} · {plan.client.name}
            </p>
          </div>
          <Badge tone="info">Client view</Badge>
        </div>
        {view.isError ? (
          <p className={quiet} data-testid="client-plan-error">
            The client plan could not be loaded. Reload the page to try again.
          </p>
        ) : !v ? (
          <p className={quiet}>Loading the client plan…</p>
        ) : (
          <ClientContent
            v={v}
            files={
              v.documents.length === 0 ? (
                <p className="text-muted">
                  No file is shared with the client.{' '}
                  <Link
                    href={stepHref(plan.id, 4)}
                    className="font-medium text-link hover:underline"
                    onClick={() => rememberPosition(plan.id, 4)}
                  >
                    Share files in Implementation Plan
                  </Link>
                </p>
              ) : (
                <ul>
                  {v.documents.map((d) => (
                    <li
                      key={d.documentId}
                      className="flex flex-wrap items-center justify-between gap-2 border-t border-divider py-1.5 first:border-t-0"
                      data-testid="client-plan-file"
                    >
                      <span className="min-w-0 break-words text-heading">{d.fileName}</span>
                      {withClient.has(d.documentId) ? (
                        <Badge tone="success">With the client now</Badge>
                      ) : d.accessEnded ? (
                        <Badge tone="warning">The client’s access to this file was ended</Badge>
                      ) : (
                        <Badge tone="warning">Goes with the next version sent</Badge>
                      )}
                    </li>
                  ))}
                </ul>
              )
            }
          />
        )}
      </div>

      <div data-testid="client-plan-internal">
        <h3 className="mb-1 text-sm font-semibold text-heading">Stays with the firm</h3>
        <ul className="list-disc pl-5 text-sm text-muted">
          <li>Internal notes</li>
          <li>The figures, their sources and their notes</li>
          <li>Assumptions and the reasons for overridden estimates</li>
          <li>
            {unshared === 0
              ? 'Files attached to the plan that are not shared (none now)'
              : `${unshared} attached ${unshared === 1 ? 'file that is' : 'files that are'} not shared`}
          </li>
        </ul>
      </div>
    </div>
  );
}
