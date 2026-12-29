'use client';

import type { MessageTemplateRow } from '@firmivra/types';
import { Button, Modal, Select, Skeleton } from '@firmivra/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorCode, errorMessage } from '../../../../../../lib/errors';
import { useApiQuery } from '../../../../../../lib/query';
import { MESSAGE_KINDS } from '../new/_components/request-draft';

/** The firm's active templates that can be a request's message: email and document request. */
async function messageTemplates(): Promise<MessageTemplateRow[]> {
  const pages = await Promise.all(
    MESSAGE_KINDS.map((kind) =>
      api.templates.list({
        tab: 'all',
        kind,
        status: 'ACTIVE',
        sort: 'name',
        direction: 'asc',
        page: 1,
        pageSize: 100,
      }),
    ),
  );
  return pages.flatMap((p) => p.items);
}

/**
 * Templates Review 3 M06: on a client or one of their services, the request checklists (what is
 * asked for) and the delivery messages (what the client reads) are two separate choices. Continue
 * opens Create Document Request with both filled in; nothing is sent or saved from here.
 */
export function RequestTemplatesDialog({
  clientId,
  serviceId,
  serviceName,
  onClose,
}: {
  clientId: string;
  /** The client's service (engagement) the request is for, when opened from one. */
  serviceId?: string;
  serviceName?: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [checklist, setChecklist] = useState('');
  const [message, setMessage] = useState('');
  const checklists = useApiQuery(['document-request-templates'], () =>
    api.documentLibrary.templates(),
  );
  const messages = useApiQuery(['templates', 'picker', 'request-messages'], messageTemplates);
  const forbidden = messages.isError && errorCode(messages.error) === 'FORBIDDEN';
  const open = () => {
    const query = new URLSearchParams({
      clientId,
      ...(serviceId ? { serviceId } : {}),
      ...(checklist ? { template: checklist } : {}),
      ...(message ? { message } : {}),
    });
    router.push(`/documents/requests/new?${query}`);
  };
  return (
    <Modal
      open
      title="Request Documents from Templates"
      subtitle={
        serviceName
          ? `For ${serviceName}. You review everything before it is sent.`
          : 'You review everything before it is sent.'
      }
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!checklist && !message} onClick={open}>
            Continue
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5" data-testid="request-templates-dialog">
        <div className="flex flex-col gap-2">
          {checklists.isPending ? (
            <Skeleton className="h-16" />
          ) : checklists.isError ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(checklists.error)}
            </p>
          ) : (
            <Select
              label="Request checklist"
              value={checklist}
              onChange={(e) => setChecklist(e.target.value)}
              options={[
                { value: '', label: 'No checklist' },
                ...checklists.data.map((t) => ({
                  value: t.id,
                  label: `${t.name} (${t.items.length} ${t.items.length === 1 ? 'document' : 'documents'})`,
                })),
              ]}
            />
          )}
          <p className="text-sm text-muted">The documents you ask the client for.</p>
        </div>
        <div className="flex flex-col gap-2">
          {messages.isPending ? (
            <Skeleton className="h-16" />
          ) : forbidden ? (
            <p className="text-sm text-text">
              Your role can&apos;t use message templates. The standard message is used.
            </p>
          ) : messages.isError ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(messages.error)}
            </p>
          ) : (
            <Select
              label="Delivery message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              options={[
                { value: '', label: 'Standard message' },
                ...messages.data.map((t) => ({ value: t.id, label: t.name })),
              ]}
            />
          )}
          <p className="text-sm text-muted">What the client reads when the request arrives.</p>
        </div>
        <Link
          href="/templates/library/document-request"
          className="text-sm font-medium text-link hover:underline"
        >
          Manage request templates
        </Link>
      </div>
    </Modal>
  );
}
