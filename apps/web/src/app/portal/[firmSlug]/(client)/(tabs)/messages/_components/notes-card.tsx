'use client';

import { type MyNote, SaveMyNoteRequest } from '@firmivra/types';
import { Button, Card, Checkbox, Input } from '@firmivra/ui';
import { NotebookPen } from 'lucide-react';
import { type FormEvent, useId, useState, useSyncExternalStore } from 'react';
import { PageState } from '../../../../../../../components/page-state';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';
import { textareaClass, when } from './message-parts';
import { REMINDER_MAX, reminderTime, toLocalInput } from './reminder-time';

// Client Portal Review 3 R05: a note's reminder links to `/messages#notes`. CSS :target misses an
// in-app navigation, so the address is read: the card is marked while it ends in #notes.
const onHashChange = (change: () => void) => {
  window.addEventListener('hashchange', change);
  return () => window.removeEventListener('hashchange', change);
};
const notesTargeted = () => window.location.hash === '#notes';

/** "Notes": this login's private notepad with an optional reminder. The firm never sees it. */
export function NotesCard({ slug }: { slug: string }) {
  const note = useApiQuery(['my-notes', slug], () => api.myNotes(slug).get());
  const targeted = useSyncExternalStore(onHashChange, notesTargeted, () => false);
  return (
    <Card
      id="notes"
      aria-current={targeted ? 'true' : undefined}
      className={`grid min-w-0 scroll-mt-24 gap-3 p-4! ${targeted ? 'ring-2 ring-action' : ''}`}
    >
      <h2 className="flex items-center gap-2 font-display text-lg font-bold text-heading">
        <NotebookPen aria-hidden className="size-6 text-firm-text" /> Notes
      </h2>
      <PageState query={note} isEmpty={() => false}>
        {(data) => <NoteForm key={data.note?.savedAt ?? 'new'} slug={slug} note={data.note} />}
      </PageState>
    </Card>
  );
}

function NoteForm({ slug, note }: { slug: string; note: MyNote | null }) {
  const noteInputId = useId();
  const pending = note?.reminder && !note.reminder.sentAt ? note.reminder.remindAt : null;
  const [body, setBody] = useState(note?.body ?? '');
  const [remind, setRemind] = useState(pending !== null);
  const [remindAt, setRemindAt] = useState(() => (pending ? toLocalInput(new Date(pending)) : ''));
  const [issue, setIssue] = useState<string | null>(null);
  // The earliest time the picker offers: when the form opened (the save checks it again).
  const [earliest] = useState(() => toLocalInput(new Date()));
  const save = useApiMutation((input: SaveMyNoteRequest) => api.myNotes(slug).save(input), {
    invalidate: ['my-notes', slug],
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    // Client Portal Review 3 R11: an empty, half-typed, mistyped or past reminder time is asked for
    // in plain words (it reached the API's check as "Invalid ISO datetime").
    const at = remind ? reminderTime(remindAt) : null;
    if (at && !at.ok) {
      setIssue(at.issue);
      return;
    }
    const parsed = SaveMyNoteRequest.safeParse({ body, remindAt: at ? at.iso : null });
    if (!parsed.success) {
      setIssue(parsed.error.issues[0]?.message ?? 'Check the note');
      return;
    }
    setIssue(null);
    save.mutate(parsed.data);
  };
  return (
    <form noValidate onSubmit={submit} className="grid gap-2">
      <label htmlFor={noteInputId} className="sr-only">
        Your note
      </label>
      <textarea
        id={noteInputId}
        rows={3}
        className={textareaClass}
        placeholder="Add a note..."
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <Checkbox
        label="Set as reminder"
        className="[&_input]:accent-firm-primary"
        checked={remind}
        onChange={(e) => setRemind(e.target.checked)}
      />
      {remind ? (
        <Input
          label="Remind me on"
          type="datetime-local"
          min={earliest}
          max={REMINDER_MAX}
          value={remindAt}
          onChange={(e) => setRemindAt(e.target.value)}
        />
      ) : null}
      {issue ? (
        <p role="alert" className="text-sm text-danger">
          {issue}
        </p>
      ) : null}
      {save.isError ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(save.error)}
        </p>
      ) : null}
      {note ? (
        <p className="text-xs text-muted">
          Saved {when.format(new Date(note.savedAt))}
          {note.reminder?.sentAt ? '. The reminder was sent.' : ''}
        </p>
      ) : null}
      <Button
        type="submit"
        className="w-full bg-firm-button! text-on-firm-button! hover:bg-firm-button-hover! focus-visible:outline-firm-primary enabled:cursor-pointer"
        disabled={save.isPending}
      >
        Save Note
      </Button>
    </form>
  );
}
