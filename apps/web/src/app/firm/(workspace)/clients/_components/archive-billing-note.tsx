'use client';

import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';

/** In the archive dialogs: how many active recurring invoices archiving these clients pauses. */
export function ArchiveBillingNote({ clientIds }: { clientIds: string[] }) {
  const q = useApiQuery(['clients', 'archive-preview', ...clientIds], () =>
    api.clients.archivePreview({ clientIds }),
  );
  const n = q.data?.recurringInvoices;
  if (n === 0) return null;
  return (
    <p className="mt-3 text-sm text-heading" data-testid="archive-billing-note" role="status">
      {n === undefined
        ? q.isError
          ? 'Any active recurring invoice of theirs will be paused. The number could not be loaded.'
          : 'Checking recurring invoices…'
        : `${n} active recurring ${n === 1 ? 'invoice' : 'invoices'} will be paused. Restoring the ${clientIds.length === 1 ? 'client' : 'clients'} does not start ${n === 1 ? 'it' : 'them'} again: someone resumes ${n === 1 ? 'it' : 'each one'}.`}
    </p>
  );
}
