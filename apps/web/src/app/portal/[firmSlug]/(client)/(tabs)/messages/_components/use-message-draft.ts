'use client';

import { useEffect, useState } from 'react';
import { draftStore, type MessageDraft, readDraft, writeDraft } from './message-draft';

/**
 * R11: keeps the message being written (see message-draft.ts). `kept` is the draft found when the
 * form mounted (the form starts from it); every change after that is kept, until `clear` once it
 * is sent. A null `current` keeps nothing (a message the screen filled in, not changed yet).
 * Mount the form only in the browser (an opened conversation or dialog), never in a server render.
 */
export function useMessageDraft(key: string, current: MessageDraft | null) {
  const [kept] = useState(() => readDraft(draftStore(), key));
  const [cleared, setCleared] = useState(false);
  const json = JSON.stringify(current);
  useEffect(() => {
    writeDraft(draftStore(), key, JSON.parse(json) as MessageDraft | null);
  }, [key, json]);
  return {
    kept,
    /** A kept draft was put back and not sent yet. */
    restored: kept !== null && !cleared,
    clear: () => {
      writeDraft(draftStore(), key, null);
      setCleared(true);
    },
  };
}
