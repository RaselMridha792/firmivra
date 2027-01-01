'use client';

import { Button } from '@firmivra/ui';
import { CheckCircle, CircleNotch, CloudWarning, PencilSimple } from '@phosphor-icons/react';
import { zonedWhen } from '../../../../../../lib/firm-zone';
import type { useDocSaving } from './use-doc-saving';

type Saving = ReturnType<typeof useDocSaving>;

/** Whether what is on the pages is saved, and since when, always in the same place. */
export function SaveState({ saving: s, zone }: { saving: Saving; zone: string | undefined }) {
  const last = s.saved.savedAt
    ? `${zonedWhen(s.saved.savedAt, zone)}${s.saved.savedByName ? ` by ${s.saved.savedByName}` : ''}`
    : null;
  const [Glyph, tone, text] = s.saving
    ? ([CircleNotch, 'text-muted', 'Saving…'] as const)
    : s.problem
      ? ([CloudWarning, 'text-danger', 'Not saved'] as const)
      : s.dirty
        ? ([PencilSimple, 'text-muted', 'Unsaved changes'] as const)
        : last
          ? ([CheckCircle, 'text-success', `Saved ${last}`] as const)
          : ([PencilSimple, 'text-muted', 'Nothing saved yet'] as const);
  return (
    <span className="flex flex-col items-end text-sm">
      <span
        role="status"
        data-testid="save-state"
        className={`flex items-center gap-1.5 font-medium ${tone}`}
      >
        <Glyph
          aria-hidden
          weight="bold"
          className={`size-4 shrink-0 ${s.saving ? 'animate-spin motion-reduce:animate-none' : ''}`}
        />
        {text}
      </span>
      {(s.dirty || s.saving) && last ? (
        <span className="text-xs text-muted" data-testid="last-saved">
          Last saved {last}
        </span>
      ) : null}
    </span>
  );
}

const notice = 'flex flex-wrap items-center justify-between gap-3 rounded-xl p-4 text-sm text-text';

/** What stopped a save, and the changes of an earlier visit, each with what can be done. */
export function SaveNotices({ saving: s, zone }: { saving: Saving; zone: string | undefined }) {
  const { problem, draft } = s;
  const run = (work: () => Promise<unknown>) => void work().catch(() => undefined);
  return (
    <>
      {draft ? (
        <div className={`${notice} bg-info-soft`} role="alert" data-testid="draft-found">
          <p className="min-w-0 flex-1">
            <strong className="text-heading">
              Changes from {zonedWhen(draft.at, zone)} were not saved.
            </strong>{' '}
            {draft.revision !== s.saved.revision
              ? 'The document was saved again after them: restoring puts your version on the pages in its place. '
              : ''}
            You can take a restored version back with Undo.
          </p>
          <span className="flex gap-2">
            <Button variant="secondary" onClick={s.discardDraft}>
              Discard
            </Button>
            <Button onClick={s.restoreDraft} disabled={!s.saved.canEdit}>
              Restore my changes
            </Button>
          </span>
        </div>
      ) : null}
      {problem ? (
        <div className={`${notice} bg-danger-soft`} role="alert" data-testid="save-problem">
          {problem.kind === 'conflict' ? (
            <>
              <p className="min-w-0 flex-1">
                <strong className="text-heading">
                  Someone else saved this document while you were writing.
                </strong>{' '}
                Your changes are still on the pages but are not saved. Open theirs (Undo brings
                yours back), or save yours in its place.
              </p>
              <span className="flex gap-2">
                <Button variant="secondary" disabled={s.saving} onClick={() => run(s.keepMine)}>
                  Save mine instead
                </Button>
                <Button disabled={s.saving} onClick={() => run(s.loadTheirs)}>
                  Open theirs
                </Button>
              </span>
            </>
          ) : (
            <>
              <p className="min-w-0 flex-1">
                <strong className="text-heading">{problem.text}</strong>{' '}
                {problem.kind === 'failed'
                  ? s.kept
                    ? 'Your changes are kept in this browser tab, and saving is tried again by itself.'
                    : 'Saving is tried again by itself. Keep this page open: this browser cannot keep a copy.'
                  : 'Your changes are not saved until this is put right.'}
              </p>
              <Button variant="secondary" disabled={s.saving} onClick={() => run(s.save)}>
                Try again now
              </Button>
            </>
          )}
        </div>
      ) : null}
    </>
  );
}
