/**
 * Step 1 opened without a draft, then Save as Draft: the address becomes `?draft=<id>`, which
 * used to swap the form for the draft's loader. The form came back from the draft without its
 * "Draft saved" note, and without anything typed in the moment between. The form now stays as
 * it is for the draft it saved itself; this keeps track of that draft.
 */
export interface OwnDraft {
  id: string;
  /** The address has shown this draft (it follows the save a moment later). */
  shown: boolean;
}

/**
 * The form's own draft after the address shows `addressDraft`: 'left' once the address had the
 * draft and then moved on (to a new person or another draft), when a fresh form is due.
 */
export function ownDraftAfter(
  own: OwnDraft | null,
  addressDraft: string | undefined,
): OwnDraft | null | 'left' {
  if (!own) return null;
  if (addressDraft === own.id) return own.shown ? own : { id: own.id, shown: true };
  return own.shown ? 'left' : own;
}
