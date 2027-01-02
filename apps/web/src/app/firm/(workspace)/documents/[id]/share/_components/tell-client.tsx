'use client';

import { roleCan } from '@firmivra/types';
import { Button } from '@firmivra/ui';
import { useState } from 'react';
import { useFirm } from '../../../../../../../components/firm-context';
import { NewThreadDialog } from '../../../../clients/[id]/messages/_components/thread-dialogs';

/**
 * Templates Review 3 M02: once a document is shared with the client, a document-ready message to
 * them from here, in the firm's own Portal Message words. Optional: the share's own email notice
 * stays as it is.
 */
export function TellClient({
  client,
  onClose,
}: {
  client: { id: string; name: string };
  onClose: () => void;
}) {
  const { role } = useFirm();
  const [open, setOpen] = useState(false);
  if (!role || !roleCan(role, 'MESSAGES', 'CREATE')) return null;
  return (
    <section
      aria-label="Tell the client"
      data-testid="tell-client"
      className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-surface p-4"
    >
      <p className="min-w-0 flex-1 text-sm text-text">
        {client.name} can open the document now. You can also send them a document-ready message in
        their portal.
      </p>
      <span className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={onClose}>
          Not Now
        </Button>
        <Button onClick={() => setOpen(true)}>Write a Message</Button>
      </span>
      {open ? (
        <NewThreadDialog
          clientId={client.id}
          initialSubject="A document is ready for you"
          onClose={() => setOpen(false)}
          onSent={onClose}
        />
      ) : null}
    </section>
  );
}
