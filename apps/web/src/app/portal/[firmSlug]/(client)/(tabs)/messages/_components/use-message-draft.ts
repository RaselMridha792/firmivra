'use client';

import { useEffect, useState } from 'react';
import { draftStore, type MessageDraft, readDraft, writeDraft } from './message-draft';

/**
 * R11: keeps the message being written (see message-draft.ts). `kept` is the draft found when the
 * form mounted (the form starts from it); every change after that is kept, until `clear` once it
 * is sent. A null key keeps nothing (a message the screen fills itself, e.g. Request Deletion).
 * Mount the form only in the browser (an opened conversation or dialog), never in a server render.
 */
export function useMessageDraft(key: string | null, current: MessageDraft) {
  const [kept] = useState(() => (key ? readDraft(draftStore(), key) : null));
  const [cleared, setCleared] = useState(false);
  const json = JSON.stringify(current);
  useEffect(() => {
    if (key) writeDraft(draftStore(), key, JSON.parse(json) as MessageDraft);
  }, [key, json]);
  return {
    kept,
    /** A kept draft was put back and not sent yet. */
    restored: kept !== null && !cleared,
    clear: () => {
      if (key) writeDraft(draftStore(), key, null);
      setCleared(true);
    },
  };
}
