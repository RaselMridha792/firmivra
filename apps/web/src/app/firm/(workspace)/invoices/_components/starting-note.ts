/**
 * Invoices Review 3 R16: the Notes to Client a new invoice starts with until someone types there,
 * by the API's rule: none when its template prints a memo of its own, else the firm's Default memo.
 * Undefined while the settings are not loaded and nothing is saved yet: the save then leaves the
 * note out and the API adds the memo itself (`saved` is what that save answered).
 */
export function startingNote({
  templateMemo,
  defaultMemo,
  saved,
}: {
  templateMemo: string | null | undefined;
  /** Null when the firm has none; undefined while not loaded. */
  defaultMemo: string | null | undefined;
  saved: string | undefined;
}): string | undefined {
  if (templateMemo?.trim()) return '';
  return defaultMemo === undefined ? saved : (defaultMemo ?? '');
}
