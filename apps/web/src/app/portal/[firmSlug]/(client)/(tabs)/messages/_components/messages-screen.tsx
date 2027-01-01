'use client';

import type { CreateMyMessageThreadRequest, MyMessageThread } from '@firmivra/types';
import { Button, type Column, Input, Table } from '@firmivra/ui';
import { ArrowRight, Eye, Mail, MessageSquareText, Send } from 'lucide-react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useDeferredValue, useMemo, useState } from 'react';
import { PageState } from '../../../../../../../components/page-state';
import { useMe } from '../../../../../../../components/signed-in';
import { api } from '../../../../../../../lib/api';
import { useApiQuery } from '../../../../../../../lib/query';
import { usePortal } from '../../../../layout';
import { draftStore } from './message-draft';
import { fromLabel, when } from './message-parts';
import { NewMessageDialog, ThreadDialog } from './thread-dialogs';
import { usePagedRows, useListParams, useScrollRestore } from '../../../_components/list-state';
import { useMessagesAllowed } from '../../../_components/my-contact';
import { keptReference } from '../../../_components/support-context';
import styles from './messages-screen.module.css';

/** Every conversation the filter and search match (R11): the API gives at most 100 at a time. */
async function allThreads(slug: string, filter: Filter, search: string | undefined) {
  const items: MyMessageThread[] = [];
  let cursor: string | undefined;
  do {
    const next = await api.myMessages(slug).list({ filter, search, cursor, limit: 100 });
    items.push(...next.items);
    cursor = next.nextCursor ?? undefined;
  } while (cursor);
  return { items };
}

const FILTERS = ['all', 'from-firm', 'sent'] as const;
type Filter = (typeof FILTERS)[number];
const sidebarBlueButton =
  'bg-firm-button! text-on-firm-button! hover:bg-firm-button-hover! focus-visible:outline-firm-primary enabled:cursor-pointer';
const secondaryBlueButton =
  'border-folder-border! text-firm-text! hover:bg-folder-surface! enabled:cursor-pointer';

/**
 * "Messages and Notes" (docs/mockups/client-portal/Messages and notes.png, N09): the threads with
 * the firm (All, from the firm, sent by me) with the unread dot, a thread to read and answer,
 * "Send a Message", and this login's private note, which the firm never sees.
 */
export function MessagesScreen() {
  const { firmSlug: slug } = useParams<{ firmSlug: string }>();
  const router = useRouter();
  const { business } = usePortal();
  // Client Portal Review 3 R02: the filter, search and page are in the address, so Back keeps them.
  const list$ = useListParams();
  const filter: Filter = FILTERS.find((f) => f === list$.get('show')) ?? 'all';
  const setFilter = (value: Filter) =>
    list$.set({ show: value === 'all' ? null : value, page: null });
  const [search, setSearch] = useState(() => list$.get('q'));
  const changeSearch = (value: string) => {
    setSearch(value);
    list$.set({ q: value.trim() ? value : null, page: null });
  };
  // Client Portal Review 3 R11: a notification's link (`?thread=`) opens that conversation.
  const searchParams = useSearchParams();
  const askPackage = searchParams.get('askPackage');
  const packageName = searchParams.get('packageName')?.slice(0, 120) ?? 'this package';
  // Client Portal Review 3 R13: Contact Support names the page, and the item only if asked;
  // the client reads and can change both before sending.
  const support = searchParams.get('support') === '1';
  const supportPage = searchParams.get('page')?.slice(0, 80) ?? 'the portal';
  const { me } = useMe();
  const supportRef =
    searchParams.get('ref') === '1' ? keptReference(draftStore(), slug, me.user.id) : null;
  const packageDraft = useMemo<CreateMyMessageThreadRequest | undefined>(
    () =>
      askPackage
        ? {
            subject: `Question about ${packageName}`,
            body: `I'm interested in ${packageName}. Could you tell me more?`,
          }
        : support
          ? {
              subject: `Help with ${supportPage}`,
              body: `I need help with ${supportPage}.${supportRef ? `\nReference: ${supportRef}` : ''}\n\n`,
            }
          : undefined,
    [askPackage, packageName, support, supportPage, supportRef],
  );
  // Client Portal Review 3 R02: Send a Message (`?compose=1`) opens a new, empty message.
  const compose = searchParams.get('compose') === '1';
  const opened = Boolean(askPackage) || support || compose;
  const [composing, setComposing] = useState(() => opened);
  const urlThread = searchParams.get('thread');
  const [openId, setOpenId] = useState<string | null>(urlThread);
  // A notice or Home item clicked while Messages is already open changes only the address: open
  // that conversation (and the composer) then too, not only on the first load.
  const [seen, setSeen] = useState({ thread: urlThread, opened });
  if (seen.thread !== urlThread || seen.opened !== opened) {
    setSeen({ thread: urlThread, opened });
    if (urlThread) setOpenId(urlThread);
    if (opened) setComposing(true);
  }
  const closeThread = () => {
    setOpenId(null);
    if (searchParams.has('thread')) list$.set({ thread: null });
  };
  const filtered = filter !== 'all' || search.trim() !== '';
  const clearFilters = () => {
    setSearch('');
    list$.set({ show: null, q: null, page: null });
  };
  const closeCompose = () => {
    setComposing(false);
    if (opened) router.replace(`/${slug}/messages`);
  };
  const canMessage = useMessagesAllowed(slug);
  const term = useDeferredValue(search.trim());
  const list = useApiQuery(['my-messages', slug, 'list', filter, term], () =>
    allThreads(slug, filter, term || undefined),
  );
  useScrollRestore(list.isSuccess);
  const filters: [Filter, string][] = [
    ['all', 'All Messages'],
    ['from-firm', `Messages from ${business.name}`],
    ['sent', 'Messages I Sent'],
  ];
  const columns: Column<MyMessageThread>[] = [
    {
      id: 'subject',
      label: 'Subject',
      cell: (t) => (
        <span className="flex items-center gap-2">
          {t.from === 'FIRM' ? (
            <Mail aria-hidden className="size-5 shrink-0 text-action" />
          ) : (
            <Send aria-hidden className="size-5 shrink-0 text-action" />
          )}
          <span className={t.unreadCount > 0 ? 'font-bold text-heading' : 'text-heading'}>
            {t.subject}
          </span>
        </span>
      ),
    },
    { id: 'from', label: 'From', cell: (t) => fromLabel(t, business.name) },
    {
      id: 'date',
      label: 'Date',
      cell: (t) => when.format(new Date(t.lastMessageAt ?? t.createdAt)),
    },
    {
      id: 'actions',
      label: 'Actions',
      cell: (t) => (
        <span className="flex items-center gap-3">
          {t.unreadCount > 0 ? (
            <span className="size-2 rounded-full bg-firm-primary">
              <span className="sr-only">Unread</span>
            </span>
          ) : null}
          <Button
            variant="ghost"
            className="text-action! underline hover:bg-folder-surface! enabled:cursor-pointer"
            onClick={() => setOpenId(t.id)}
            aria-label={`View ${t.subject}`}
          >
            <Eye aria-hidden className="size-4" /> View
          </Button>
        </span>
      ),
    },
  ];
  // Client Portal Review 3 R02: the page is in the address too.
  const paged = usePagedRows(list.data?.items ?? [], columns);
  return (
    <div className={`${styles.messagesPage} grid min-w-0 grid-cols-1 gap-4`}>
      <div className="grid min-w-0 grid-cols-1 gap-4 rounded-card bg-surface p-4 md:p-6">
        <header className="flex flex-col gap-4 md:flex-row md:items-start">
          <MessageSquareText
            aria-hidden
            className="size-16 shrink-0 rounded-full bg-folder-surface p-4 text-firm-text"
          />
          <div className="flex-1">
            <h1 className="font-display text-3xl font-bold text-heading">Messages and Notes</h1>
            <p className="text-text">
              Send messages to our team and view all conversations in one place. Keep track of
              important updates, questions, and next steps.
            </p>
          </div>
          {/* CP-4f: only while the firm takes new messages (the API refuses otherwise). */}
          {canMessage ? (
            <Button className={sidebarBlueButton} onClick={() => setComposing(true)}>
              Send a Message <ArrowRight aria-hidden className="size-5" />
            </Button>
          ) : null}
        </header>
        <div className="flex flex-wrap items-end gap-2">
          <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
            {filters.map(([value, label]) => (
              <Button
                key={value}
                variant={filter === value ? 'primary' : 'secondary'}
                className={filter === value ? sidebarBlueButton : secondaryBlueButton}
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
              >
                {label}
              </Button>
            ))}
          </div>
          {filtered ? (
            <Button variant="ghost" className="text-action! underline" onClick={clearFilters}>
              Clear filters
            </Button>
          ) : null}
          <div className="ml-auto w-full md:w-64">
            <Input
              label="Search"
              type="search"
              placeholder="Search messages…"
              value={search}
              onChange={(e) => changeSearch(e.target.value)}
            />
          </div>
        </div>
        <PageState query={list}>
          {(data) => (
            <Table
              caption="Messages"
              rows={data.items.length ? paged.rows : data.items}
              columns={columns}
              rowKey={(t) => t.id}
              pageSize={paged.pageSize}
              server={paged.server}
              emptyTitle={filtered ? 'No messages match' : 'No messages'}
              emptyText={
                filtered
                  ? 'No conversation matches this filter or search. Clear filters to see them all.'
                  : 'Conversations with your firm will appear here.'
              }
            />
          )}
        </PageState>
      </div>
      <ThreadDialog slug={slug} threadId={openId} onClose={closeThread} />
      <NewMessageDialog
        slug={slug}
        open={composing}
        onClose={closeCompose}
        draft={packageDraft}
        title={askPackage ? 'Ask About This Package' : support ? 'Contact Support' : undefined}
        onSent={(id) => {
          setComposing(false);
          if (opened) router.replace(`/${slug}/messages`);
          setOpenId(id);
        }}
      />
    </div>
  );
}
