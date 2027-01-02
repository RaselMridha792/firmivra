'use client';

import { useClientRecord } from '../../clients/[id]/_components/use-client-record';

/** Before a send: the client has no active primary portal login, so nobody gets the notice. */
export function NoPortalLogin({ clientId }: { clientId: string }) {
  const record = useClientRecord(clientId);
  if (
    !record.data ||
    record.data.portalLogins.some((l) => l.portalRole === 'PRIMARY' && l.status === 'ACTIVE')
  )
    return null;
  return (
    <p
      role="status"
      className="rounded-lg bg-warning-soft p-3 text-sm text-warning"
      data-testid="no-portal-login"
    >
      This client has no active primary portal login, so nobody is notified. Invite them to the
      portal first.
    </p>
  );
}
