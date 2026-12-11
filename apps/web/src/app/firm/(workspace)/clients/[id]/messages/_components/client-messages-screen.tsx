'use client';

import type { MessageThread } from '@firmivra/types';
import { Button, Card, Input, Table, type Column } from '@firmivra/ui';
import { Eye, Mail } from 'lucide-react';
import { useParams, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { PageState } from '../../../../../../../components/page-state';
import { api } from '../../../../../../../lib/api';
import { useApiQuery } from '../../../../../../../lib/query';
import { PendingMessages } from '../../../../messages/_components/pending-messages';
import { ClientTabHeader } from '../../_components/client-tab-header';
import { LeadThreadsCard } from './lead-threads-card';
import { NotesCard } from './notes-card';
import { NewThreadDialog, ThreadDialog } from './thread-dialogs';
import { when } from './parts';

const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** F10: one client's messages and internal notes, styled after Messages and notes.png. */
export function ClientMessagesScreen() {
  const { id } = useParams<{ id: string }>();
  // Clients Review 2 N8-12: Overview's Unread messages opens this tab with ?unread=1.
  const opened = useSearchParams().get('unread') === '1';
  const [unread, setUnread] = useState(opened);
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [cursors, setCursors] = useState<string[]>([]);
  // R11: a notice email's ?thread= opens that thread.
  const linked = useSearchParams().get('thread') ?? '';
  const [open, setOpen] = useState<string | null>(THREAD_ID.test(linked) ? linked : null);
  const [composing, setComposing] = useState(false);
  // Clients Review 2 (§23): Internal Notes can be hidden to give Messages the width.
  const [notesOpen, setNotesOpen] = useState(true);
  const cursor = cursors.at(-1);
  const query = {
    ...(search ? { search } : {}),
    ...(unread ? { unread: 'true' as const } : {}),
    ...(cursor ? { cursor } : {}),
  };
  const threads = useApiQuery(['messages', 'client', id, query], () =>
    api.messages.listForClient(id, query),
  );

  const columns: Column<MessageThread>[] = [
    {
      id: 'subject',
      label: 'Subject',
      // §23: the Subject takes the room; a long one wraps less.
      className: 'w-full min-w-56',
      cell: (t) => (
        <span className="flex items-center gap-3">
          <Mail aria-hidden className="size-5 shrink-0 text-action" />
          <span className={t.unreadCount ? 'font-semibold' : ''}>{t.subject}</span>
        </span>
      ),
    },
    {
      id: 'from',
      label: 'From',
      className: 'whitespace-nowrap',
      cell: (t) => t.lastMessage?.senderName ?? '—',
    },
    {
      id: 'date',
      label: 'Date',
      cell: (t) => (
        <span className="whitespace-nowrap">
          {when.format(new Date(t.lastMessage?.createdAt ?? t.createdAt))}
        </span>
      ),
    },
    {
      id: 'actions',
      label: 'Actions',
      cell: (t) => (
        <span className="relative flex items-center gap-2">
          <span
            aria-hidden
            className={`size-2.5 shrink-0 rounded-full ${t.unreadCount ? 'bg-action' : ''}`}
          />
          {t.unreadCount ? <span className="sr-only">{t.unreadCount} unread</span> : null}
          <Button variant="ghost" onClick={() => setOpen(t.id)} aria-label={`View ${t.subject}`}>
            <Eye aria-hidden className="size-5" /> View
          </Button>
        </span>
      ),
    },
  ];
  const show = (next: boolean) => {
    setUnread(next);
    setCursors([]);
  };

  return (
    <div className="flex flex-col gap-4">
      {/* P4-7: the profile's one heading row; Hide / Show Internal Notes is in its menu. */}
      <ClientTabHeader
        title="Messages and Notes"
        description="Message this client and keep your team's notes about them in one place."
        primary={<Button onClick={() => setComposing(true)}>New Message</Button>}
        secondary={[
          {
            label: notesOpen ? 'Hide Internal Notes' : 'Show Internal Notes',
            onSelect: () => setNotesOpen((open) => !open),
          },
        ]}
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card
          className={`flex min-w-0 flex-col gap-4 ${notesOpen ? 'lg:col-span-2' : 'lg:col-span-3'}`}
        >
          <div className="flex flex-wrap items-end gap-3">
            <Button variant={unread ? 'secondary' : 'primary'} onClick={() => show(false)}>
              All Messages
            </Button>
            <Button variant={unread ? 'primary' : 'secondary'} onClick={() => show(true)}>
              Unread
            </Button>
            <form
              role="search"
              className="ml-auto w-full sm:w-72"
              onSubmit={(e) => {
                e.preventDefault();
                setSearch(typed.trim());
                setCursors([]);
              }}
            >
              <Input
                label="Search messages"
                type="search"
                placeholder="Search messages…"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
              />
            </form>
          </div>
          <PageState query={threads}>
            {(page) => (
              <Table
                caption="Messages"
                rows={page.items}
                columns={columns}
                rowKey={(t) => t.id}
                emptyTitle="No messages"
                emptyText="Nothing to show here yet."
                server={{
                  page: cursors.length + 1,
                  hasPrevious: cursors.length > 0,
                  hasNext: page.nextCursor !== null,
                  onPrevious: () => setCursors(cursors.slice(0, -1)),
                  onNext: () => page.nextCursor && setCursors([...cursors, page.nextCursor]),
                  onSort: () => undefined,
                }}
              />
            )}
          </PageState>
          {/* M24/M30: this client's drafts and scheduled messages, with Edit and Cancel. */}
          <PendingMessages clientId={id} />
          {/* P4-1: the conversations from when this client was a lead (they stay on the lead). */}
          <LeadThreadsCard clientId={id} />
        </Card>
        {/* Hidden, not removed: a note being typed is still there when the notes come back. */}
        <div id="client-internal-notes" className={notesOpen ? 'min-w-0' : 'hidden'}>
          <NotesCard clientId={id} />
        </div>
      </div>
      {open ? <ThreadDialog threadId={open} onClose={() => setOpen(null)} /> : null}
      {composing ? <NewThreadDialog clientId={id} onClose={() => setComposing(false)} /> : null}
    </div>
  );
}
