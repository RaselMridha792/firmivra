/**
 * Bookkeeping I01 (lead fix, Dec 17): what Sync All says, from how many syncs the API queued.
 * A provider not yet set up in Firmivra is skipped, so "every connected client" could be untrue.
 */
export function syncAllNotice(queued: number): string {
  if (queued === 0) {
    return "Nothing was synced: no connected client's accounting software is set up in Firmivra yet. Integrations shows who acts next.";
  }
  return `Sync requested for ${String(queued)} connected ${queued === 1 ? 'client' : 'clients'}.`;
}
