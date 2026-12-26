/** Every unsent portal message kept in this tab (Messages, Client Portal Review 3 R11). */
export const MESSAGE_DRAFT_PREFIX = 'firmivra.portal.message-draft.';

/**
 * Signing out removes them, so the next person to use the tab finds nothing of this one's. A
 * session that only ran out keeps them: the same login gets its message back after signing in.
 */
export function dropMessageDrafts(
  store: Pick<Storage, 'length' | 'key' | 'removeItem'> | null = tabStore(),
): void {
  if (!store) return;
  try {
    const keys = Array.from({ length: store.length }, (_, n) => store.key(n));
    for (const key of keys) if (key?.startsWith(MESSAGE_DRAFT_PREFIX)) store.removeItem(key);
  } catch {
    // Storage blocked: nothing was kept there either.
  }
}

function tabStore(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}
