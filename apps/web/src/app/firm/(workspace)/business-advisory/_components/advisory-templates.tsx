'use client';

import { ActionMenu, Button, Modal } from '@firmivra/ui';
import { ChatText, FilePlus, ListChecks } from '@phosphor-icons/react';
import { useState } from 'react';
import { useOriginNavigate } from '../../../../../components/origin-link';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import {
  advisoryChecklistHref,
  advisoryMessageHref,
  checklistTemplates,
} from './advisory-templates-fit';

/**
 * Templates M14: the firm's shared templates where advisory staff work on a client, from the
 * client's page: an onboarding or meeting checklist (a Task template, started as this client's
 * tasks on their advisory engagement), a follow-up message (New Message, whose Use a Template
 * offers the Email, Text and Portal templates) and a document request (the Documents tab, whose
 * Request Document takes a Document Request template). Nothing is copied: each opens the module's
 * own start from the one library.
 */
export function AdvisoryTemplatesMenu({
  client,
  engagementId,
  documentsHref,
}: {
  client: { id: string; name: string } | undefined;
  engagementId: string | null | undefined;
  documentsHref: string;
}) {
  const navigate = useOriginNavigate();
  const [checklist, setChecklist] = useState(false);
  return (
    <>
      <ActionMenu
        label="Use a Template"
        trigger={<span>Use a Template</span>}
        sections={[
          {
            items: [
              {
                label: 'Onboarding or Meeting Checklist',
                icon: ListChecks,
                onSelect: () => setChecklist(true),
                ...(client ? {} : { disabled: 'Loading the client…' }),
              },
              {
                label: 'Follow-Up Message',
                icon: ChatText,
                onSelect: () => client && navigate(advisoryMessageHref(client.id)),
                ...(client ? {} : { disabled: 'Loading the client…' }),
              },
              {
                label: 'Document Request',
                icon: FilePlus,
                onSelect: () => navigate(documentsHref),
                ...(client ? {} : { disabled: 'Loading the client…' }),
              },
            ],
          },
        ]}
      />
      {checklist && client ? (
        <ChecklistDialog
          client={client}
          engagementId={engagementId ?? null}
          onClose={() => setChecklist(false)}
        />
      ) : null}
    </>
  );
}

function ChecklistDialog({
  client,
  engagementId,
  onClose,
}: {
  client: { id: string; name: string };
  engagementId: string | null;
  onClose: () => void;
}) {
  const navigate = useOriginNavigate();
  const list = useApiQuery(['templates', 'picker', 'TASK'], () =>
    api.templates.list({
      tab: 'all',
      kind: 'TASK',
      status: 'ACTIVE',
      sort: 'name',
      direction: 'asc',
      page: 1,
      pageSize: 100,
    }),
  );
  const { ready, unlinked } = checklistTemplates(list.data?.items ?? []);
  return (
    <Modal
      open
      title="Start a Checklist"
      subtitle={`From the firm's Task templates, as ${client.name}'s tasks on this advisory service. You choose who does each and when before they are made.`}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
      }
    >
      <div className="flex flex-col gap-3" data-testid="advisory-checklists">
        {list.isPending ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : list.isError ? (
          <p role="alert" className="text-sm text-danger">
            The templates could not be loaded. Try again.
          </p>
        ) : ready.length === 0 ? (
          <p className="text-sm text-muted">
            No Task template is ready yet. In Templates, open a Task template and choose the task
            template it stands for under Structure.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-divider">
            {ready.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-sm font-medium text-heading">{t.name}</span>
                <Button
                  aria-label={`Start ${t.name}`}
                  onClick={() =>
                    navigate(advisoryChecklistHref(t.linkedTemplateId!, client.id, engagementId))
                  }
                >
                  Start
                </Button>
              </li>
            ))}
          </ul>
        )}
        {unlinked.length > 0 ? (
          <p className="text-xs text-muted" data-testid="advisory-checklists-unlinked">
            Not ready ({unlinked.map((t) => t.name).join(', ')}): choose the task template each
            stands for under Structure in Templates first.
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
