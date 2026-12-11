/**
 * R11: a message the client is writing is kept in this browser tab (sessionStorage) until it is
 * sent, so closing the conversation, a failed send or a reload doesn't lose it. Gone when the tab
 * closes; never sent anywhere.
 */
export interface MessageDraft {
  subject?: string;
  body: string;
  /** Files already uploaded for it (they are in My Documents either way). */
  files: { id: string; fileName: string }[];
}

type DraftStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** One draft per conversation, and one for a new message. */
export const draftKey = (slug: string, threadId: string | null) =>
  `firmivra.portal.message-draft.${slug}.${threadId ?? 'new'}`;

const isEmpty = (d: MessageDraft) => !d.subject?.trim() && !d.body.trim() && d.files.length === 0;

export function readDraft(store: DraftStore | null, key: string): MessageDraft | null {
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<MessageDraft>;
    if (typeof d.body !== 'string' || !Array.isArray(d.files)) return null;
    const files = d.files.filter(
      (f): f is MessageDraft['files'][number] =>
        typeof f?.id === 'string' && typeof f?.fileName === 'string',
    );
    return {
      ...(typeof d.subject === 'string' ? { subject: d.subject } : {}),
      body: d.body,
      files,
    };
  } catch {
    return null;
  }
}

/** Keeps the draft; an empty one (or null, once sent) is removed. */
export function writeDraft(store: DraftStore | null, key: string, draft: MessageDraft | null) {
  if (!store) return;
  try {
    if (!draft || isEmpty(draft)) store.removeItem(key);
    else store.setItem(key, JSON.stringify(draft));
  } catch {
    // Storage full or blocked: the draft simply isn't kept.
  }
}

/** The tab's sessionStorage, or null where there is none (server render, blocked storage). */
export function draftStore(): DraftStore | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}
