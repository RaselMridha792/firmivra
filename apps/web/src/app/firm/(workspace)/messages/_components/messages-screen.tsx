'use client';

import {
  filesOnlyBody,
  type LeadMessageChannel,
  type LeadMessageThread,
  type LeadThreadContact,
  type MessageThread,
  type OutboundRecipientStatus,
} from '@firmivra/types';
import {
  Avatar,
  Button,
  FilterChip,
  FilterGroup,
  Input,
  Modal,
  Textarea,
  Toast,
} from '@firmivra/ui';
import {
  CalendarBlank,
  ChatCircleDots,
  Envelope,
  FileText,
  Funnel,
  Gear,
  MagnifyingGlass,
  PaperPlaneRight,
  PaperPlaneTilt,
  Phone,
  Plus,
} from '@phosphor-icons/react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { MessageFiles } from '../../../../../components/message-files';
import { OriginLink } from '../../../../../components/origin-link';
import { TemplatePicker as SharedTemplatePicker } from '../../../../../components/template-picker';
import { api } from '../../../../../lib/api';
import { useFirmZone, zonedDayKey, zonedTime, zonedWhen } from '../../../../../lib/firm-zone';
import { errorMessage } from '../../../../../lib/errors';
import { shouldRetry, useApiQuery } from '../../../../../lib/query';
import { AttachFiles, type ChosenFile, ChosenFiles } from './attach-files';
import { EmailChoices, useEmailChoices } from '../../../../../components/message-email-choices';
import { LeaveDialog } from '../../../../../components/leave-message-dialog';
import { EmojiPicker, plainText, TEMPLATE_KIND, TemplatePicker, useCaret } from './compose-tools';
import { PendingMessages } from './pending-messages';
import { RecentActivity } from './recent-activity';
import { ClientTagsDialog, clientTagsKey, ThreadActions } from './thread-actions';
import { TextAction } from './text-action';
import {
  activeFilters,
  addressOf,
  byActivity,
  contactOf,
  type InboxThread,
  inView,
  isLead,
  type MessagesView,
  readView,
  REPLIES,
  SINCE,
  STARTED,
  TABS,
  type TabId,
} from './messages-view';

const KEY = ['messages'] as const;
const day = (iso: string, timeZone?: string) => {
  const today = zonedDayKey(new Date().toISOString(), timeZone);
  return zonedDayKey(iso, timeZone) === today ? zonedTime(iso, timeZone) : zonedWhen(iso, timeZone);
};
/** M27: how often the open conversation and the inbox look for changes (only while visible). */
const CONVERSATION_REFRESH_MS = 15_000;
const INBOX_REFRESH_MS = 30_000;
const card = 'min-w-0 rounded-xl bg-surface p-4 shadow-md';
const quiet = 'rounded-lg bg-canvas p-4 text-center text-sm text-muted';
const gold =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-control bg-gold px-5 text-sm font-semibold text-on-action hover:opacity-90 disabled:opacity-50';
const subtle =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-control border border-border bg-surface px-4 text-sm font-medium text-text hover:bg-canvas disabled:opacity-50';
/** MSG-F04: the blue secondary actions beside the gold New Message. */
const blue =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-control border border-action bg-surface px-4 text-sm font-semibold text-action hover:bg-accent-soft';
const select =
  'h-10 w-full rounded-lg border border-divider bg-surface px-3 text-sm font-normal text-text';
const tag = 'rounded-md bg-canvas px-2 py-0.5 text-xs font-medium text-muted';

const relatedLabel = (t: InboxThread) =>
  isLead(t)
    ? 'Lead'
    : t.related
      ? t.related.type.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
      : 'Client';
/** How a lead's email or text went. */
const DELIVERY: Record<OutboundRecipientStatus, string> = {
  QUEUED: 'Queued',
  SENT: 'Sent',
  DELIVERED: 'Delivered',
  READ: 'Read',
  FAILED: 'Not delivered',
  SKIPPED: 'Not sent',
};
/** Why the next email or text to a lead did not go (the API's codes). */
const LEAD_SEND: Record<string, string> = {
  NO_CONTACT: 'This lead has no email address or mobile number for this channel.',
  NO_CONSENT: 'This lead has not agreed to get messages on this channel.',
  SUPPRESSED: 'Messages to this lead on this channel are stopped (an opt-out or a bounce).',
  PROVIDER_UNAVAILABLE: 'This channel is turned off or not set up for your firm.',
  NOT_PERMITTED: 'This lead cannot get messages.',
  SEND_FAILED: 'This message did not go out. Try again in a moment.',
  NOT_KEPT: 'It went out, but it could not be kept in this conversation.',
};
const EMPTY: Partial<Record<TabId, string>> = {
  leads: 'No conversations with leads yet.',
  automations: 'No conversations opened by an automation.',
  archived: 'No archived conversations.',
};

/** The search text, a moment after typing stops: the API searches it (MSG-F01). */
function useSettled(value: string, ms = 250) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return settled;
}

/** /messages: the firm's inbox, the open conversation and the client beside it. */
export function MessagesScreen({
  initialView = readView({}),
}: {
  /** The view from the address: tab, search, open thread, filters (MSG-F08), client (SH5). */
  initialView?: MessagesView;
} = {}) {
  const timeZone = useFirmZone();
  const qc = useQueryClient();
  const [view, setView] = useState(initialView);
  const update = (patch: Partial<MessagesView>) => setView((v) => ({ ...v, ...patch }));
  const scoped = useApiQuery([...KEY, 'scoped-client', view.clientId], async () =>
    view.clientId ? api.clients.get(view.clientId) : null,
  );
  // MSG-F23: each lead conversation's reply channel (the panel's Text sets SMS).
  const [leadChannel, setLeadChannel] = useState<Record<string, LeadMessageChannel>>({});
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const term = useSettled(view.q.trim());
  const search = term ? { search: term } : {};
  // The previous results stay while a new search loads: the open thread and its panel stay.
  const inbox = useQuery({
    queryKey: [...KEY, 'inbox', term],
    queryFn: () => api.messages.inbox({ ...search, limit: 100 }),
    placeholderData: keepPreviousData,
    retry: shouldRetry,
    // M27: new messages and unread counts arrive without a refresh.
    refetchInterval: INBOX_REFRESH_MS,
  });
  const archive = useQuery({
    queryKey: [...KEY, 'inbox', 'archived', term],
    queryFn: () => api.messages.inbox({ ...search, archived: 'true', limit: 100 }),
    placeholderData: keepPreviousData,
    retry: shouldRetry,
  });
  // MSG-F03: conversations with leads (their emails and texts), in All Messages and Leads.
  const leadInbox = useQuery({
    queryKey: [...KEY, 'leads', term],
    queryFn: () => api.messages.leads.list({ ...search, limit: 100 }),
    placeholderData: keepPreviousData,
    retry: shouldRetry,
  });
  const unread = useApiQuery([...KEY, 'unread'], () => api.messages.unreadCount());
  const clientThreads = inbox.data?.items ?? [];
  const all: InboxThread[] = [...clientThreads, ...(leadInbox.data?.items ?? [])].sort(byActivity);
  const archived = archive.data?.items ?? [];
  const sources =
    view.tab === 'archived'
      ? [archive]
      : view.tab === 'leads'
        ? [leadInbox]
        : view.tab === 'all'
          ? [inbox, leadInbox]
          : [inbox];
  const pending = sources.some((q) => q.isPending);
  const failed = sources.some((q) => q.isError);
  const pool: InboxThread[] = view.tab === 'archived' ? archived : all;
  // The client filter (SH5): the threads' clients, and the one a workspace opened with.
  const clientChoices = [
    ...new Map([
      ...(scoped.data ? [[scoped.data.id, scoped.data.displayName] as const] : []),
      ...[...clientThreads, ...archived].map((t) => [t.client.id, t.client.displayName] as const),
    ]).entries(),
  ].sort((a, b) => a[1].localeCompare(b[1]));
  const rows = pool.filter((t) => inView(t, view));
  // The chosen thread, or the list's first when a new search no longer has it. A thread the
  // address names waits for every list, so another thread never shows in its place meanwhile.
  const chosen = [...all, ...archived].find((t) => t.id === view.thread);
  const loaded = !inbox.isPending && !archive.isPending && !leadInbox.isPending;
  const waiting = view.thread !== '' && !chosen && !loaded;
  const current = chosen ?? (waiting ? undefined : rows[0]);
  // The address follows the view, so Back to Messages returns to this thread, list and search;
  // a thread the loaded lists no longer have is left out of it.
  const address = addressOf(loaded && !chosen ? { ...view, thread: '' } : view);
  useEffect(() => {
    if (address !== `${window.location.pathname}${window.location.search}`)
      window.history.replaceState(null, '', address);
  }, [address]);
  const refresh = () => qc.invalidateQueries({ queryKey: [...KEY] });
  const unfiltered = { clientId: '', since: '', replies: '', started: '' } as const;
  const count = (id: TabId) =>
    id === 'unread'
      ? (unread.data?.total ?? 0)
      : id === 'archived'
        ? archived.length
        : all.filter((t) => inView(t, { ...view, ...unfiltered, tab: id })).length;
  const filters = activeFilters(view);
  const filtered = filters.length > 0 || view.clientId !== '';

  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="messages-page">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <span
            aria-hidden
            className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-action text-on-action sm:size-20"
          >
            <ChatCircleDots weight="fill" className="size-10" />
          </span>
          <div className="min-w-0">
            <h1
              data-testid="page-title"
              className="font-display text-3xl font-bold text-heading sm:text-4xl"
            >
              Messages
            </h1>
            <p className="text-base text-muted">
              Stay connected with your clients — all in one place.
            </p>
          </div>
        </div>
        <div className="flex flex-col items-start gap-2 xl:items-end">
          <div className="flex flex-wrap gap-2">
            {/* MSG-F09: New Message is its own page (Frame 2), for this client when one is chosen. */}
            <OriginLink
              href={`/messages/new${view.clientId ? `?${new URLSearchParams({ clientId: view.clientId, ...(view.service ? { subject: view.service } : {}) }).toString()}` : ''}`}
              className={gold}
              data-testid="messages-new"
            >
              <Plus aria-hidden weight="bold" className="size-5" /> New Message
            </OriginLink>
            {/* MSG-F06: the Messages bulk builder, with Back to Messages. */}
            <OriginLink href="/messages/bulk" className={blue} data-testid="messages-bulk">
              <PaperPlaneTilt aria-hidden weight="fill" className="size-5" /> Send Bulk Message
            </OriginLink>
            {/* MSG-F07: the shared Templates library, on its message templates. */}
            <OriginLink
              href="/templates/library/portal-message"
              className={blue}
              data-testid="messages-templates"
            >
              <FileText aria-hidden weight="fill" className="size-5" /> Message Templates
            </OriginLink>
          </div>
          {/* MSG-F02: message-specific settings, with Back to Messages (Frame 1: under the actions). */}
          <OriginLink href="/messages/settings" className={blue} data-testid="messages-settings">
            <Gear aria-hidden weight="fill" className="size-5" /> Settings
          </OriginLink>
        </div>
      </header>
      {message ? (
        <Toast message={message.text} tone={message.tone} onDismiss={() => setMessage(undefined)} />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Message views"
          className="relative flex max-w-full overflow-x-auto border-b border-divider"
        >
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={view.tab === t.id}
              onClick={() => update({ tab: t.id, thread: '' })}
              className={`-mb-px min-h-11 shrink-0 border-b-2 px-4 text-sm whitespace-nowrap ${view.tab === t.id ? 'border-action font-semibold text-action' : 'border-transparent font-medium text-heading hover:text-action'}`}
            >
              {t.label}
              {t.id === 'all' || t.id === 'unread' || count(t.id) > 0 ? (
                <span className="ml-1 rounded-pill bg-info-soft px-1.5 text-xs text-info">
                  {count(t.id)}
                </span>
              ) : null}
            </button>
          ))}
        </div>
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
          <label className="flex h-10 min-w-0 items-center gap-2 text-sm text-heading">
            <span className="sr-only">Client</span>
            <select
              aria-label="Client"
              data-testid="messages-client"
              value={view.clientId}
              onChange={(e) => update({ clientId: e.target.value, thread: '' })}
              className="h-10 max-w-60 rounded-lg border border-divider bg-surface px-3 text-sm text-text"
            >
              <option value="">All clients</option>
              {clientChoices.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="order-first flex h-10 w-full min-w-0 items-center gap-2 rounded-lg border border-divider bg-surface px-3 text-muted focus-within:outline-2 focus-within:outline-focus sm:order-none sm:w-64">
            <MagnifyingGlass aria-hidden weight="bold" className="size-4 shrink-0" />
            <span className="sr-only">Search messages</span>
            <input
              type="search"
              value={view.q}
              onChange={(e) => update({ q: e.target.value })}
              placeholder="Search messages..."
              className="w-full bg-transparent text-sm text-text outline-none placeholder:text-muted"
            />
          </label>
          <FilterButton view={view} onChange={update} />
        </div>
      </div>
      {filters.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="messages-filters">
          {filters.map((f) => (
            <FilterChip key={f.key} label={f.label} onRemove={() => update({ [f.key]: '' })} />
          ))}
          <button
            type="button"
            className="text-sm font-medium text-link underline"
            onClick={() => update({ since: '', replies: '', started: '' })}
          >
            Clear Filters
          </button>
        </div>
      ) : null}

      {failed ? (
        <p role="alert" className={quiet} data-testid="messages-error">
          Messages are not available right now. We could not load them. Try again in a moment.
        </p>
      ) : null}

      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[22rem_minmax(0,1fr)_20rem]">
        <section
          className={`${card} flex flex-col gap-2`}
          aria-label="Conversations"
          data-testid="thread-list"
        >
          {pending ? <p className={quiet}>Loading…</p> : null}
          {!pending && rows.length === 0 ? (
            <p className={quiet}>
              {view.clientId && !term && view.tab === 'all' && filters.length === 0
                ? `No conversations with ${scoped.data?.displayName ?? 'this client'} yet. Start one with New Message.`
                : !term && !filtered && EMPTY[view.tab]
                  ? EMPTY[view.tab]
                  : pool.length === 0 && !term
                    ? 'No conversations yet. Start one with New Message.'
                    : 'No conversations match.'}
            </p>
          ) : null}
          <ul className="flex max-h-176 flex-col gap-2 overflow-auto">
            {rows.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  data-testid="thread-row"
                  aria-current={current?.id === t.id}
                  onClick={() => update({ thread: t.id })}
                  className={`flex w-full gap-3 rounded-lg border p-3 text-left hover:bg-canvas ${current?.id === t.id ? 'border-action bg-info-soft' : 'border-divider'}`}
                >
                  <Avatar name={contactOf(t).displayName} size="lg" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span
                        className={`truncate text-sm ${!isLead(t) && t.unreadCount ? 'font-bold' : 'font-semibold'} text-heading`}
                      >
                        {contactOf(t).displayName}
                      </span>
                      <span className="shrink-0 text-xs text-muted">
                        {day(t.lastMessage?.createdAt ?? t.createdAt, timeZone)}
                      </span>
                    </span>
                    <span className="block truncate text-xs text-muted">
                      {t.lastMessage?.excerpt ?? t.subject}
                    </span>
                    <span className="mt-1 flex items-center justify-between gap-2">
                      <span className="flex flex-wrap gap-1">
                        <span className="rounded-md bg-info-soft px-2 py-0.5 text-xs font-medium text-info">
                          {relatedLabel(t)}
                        </span>
                        {!isLead(t) && t.automated ? <span className={tag}>Automation</span> : null}
                        {t.archivedAt ? <span className={tag}>Archived</span> : null}
                      </span>
                      {!isLead(t) && t.unreadCount ? (
                        <span className="rounded-pill bg-action px-2 text-xs font-semibold text-on-action">
                          {t.unreadCount}
                        </span>
                      ) : null}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted">
            Showing {rows.length} of {pool.length} conversations
          </p>
        </section>

        {current && isLead(current) ? (
          <LeadConversation
            key={current.id}
            thread={current}
            channel={leadChannel[current.id] ?? 'EMAIL'}
            onChannel={(c) => setLeadChannel((was) => ({ ...was, [current.id]: c }))}
            onChanged={refresh}
            onNotice={(text, tone) => setMessage({ text, tone })}
          />
        ) : current ? (
          <Conversation
            key={current.id}
            thread={current}
            onChanged={refresh}
            onNotice={(text, tone) => setMessage({ text, tone })}
          />
        ) : (
          <section className={card} aria-label="Conversation">
            <p className={quiet}>{waiting ? 'Loading…' : 'Choose a conversation to read it.'}</p>
          </section>
        )}
        {current && isLead(current) ? (
          <LeadPanel
            key={`l${current.lead.id}`}
            lead={current.lead}
            // MSG-F23: Text turns this conversation's reply into a text.
            onText={() => setLeadChannel((was) => ({ ...was, [current.id]: 'SMS' }))}
          />
        ) : current ? (
          <ContactPanel
            key={`c${current.client.id}`}
            thread={current}
            onChanged={refresh}
            onNotice={(text, tone) => setMessage({ text, tone })}
            onOpenThread={(id) => update({ thread: id })}
          />
        ) : (
          <aside className={card} aria-label="Client" />
        )}
      </div>
    </div>
  );
}

/** MSG-F05: Filter beside Search: when the last message was, replies open or closed, who began. */
function FilterButton({
  view,
  onChange,
}: {
  view: MessagesView;
  onChange: (patch: Partial<MessagesView>) => void;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const applied = activeFilters(view).length;
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) =>
      rootRef.current && !rootRef.current.contains(event.target as Node) && setOpen(false);
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  const choice = <K extends 'since' | 'replies' | 'started'>(
    key: K,
    title: string,
    options: readonly { id: MessagesView[K]; label: string }[],
  ) => (
    <FilterGroup title={title}>
      <select
        aria-label={title}
        className={select}
        value={view[key]}
        onChange={(e) => onChange({ [key]: e.target.value } as Partial<MessagesView>)}
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </FilterGroup>
  );
  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
        className="inline-flex h-10 items-center gap-2 rounded-lg border border-divider bg-surface px-4 text-sm font-semibold text-action hover:bg-canvas"
      >
        <Funnel aria-hidden weight="fill" className="size-4.5" />
        Filter
        {applied > 0 ? (
          <span className="rounded-pill bg-action px-1.5 text-xs text-on-action">{applied}</span>
        ) : null}
      </button>
      {open ? (
        <div
          id={panelId}
          role="region"
          aria-label="Filter conversations"
          onKeyDown={(event) => event.key === 'Escape' && setOpen(false)}
          className="absolute top-full right-0 z-20 mt-2 flex w-[min(20rem,calc(100vw-2rem))] flex-col gap-4 rounded-xl border border-divider bg-surface p-4 shadow-lg"
        >
          {choice('since', 'Last message', SINCE)}
          {choice('replies', 'Replies', REPLIES)}
          {choice('started', 'Started by', STARTED)}
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => onChange({ since: '', replies: '', started: '' })}
            >
              Clear Filters
            </Button>
            <Button onClick={() => setOpen(false)}>Done</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * M18 (Messaging Review 2): find words in one conversation. Only the messages that match stay
 * (their text or a file's name), with how many; clearing the box shows them all again.
 */
function useConversationSearch<
  T extends { body: string; attachments?: readonly { fileName: string }[] },
>(items: readonly T[]) {
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const shown = term
    ? items.filter(
        (m) =>
          m.body.toLowerCase().includes(term) ||
          (m.attachments ?? []).some((a) => a.fileName.toLowerCase().includes(term)),
      )
    : items;
  const box = (
    <div className="flex flex-col gap-1" data-testid="conversation-search">
      <Input
        label="Search this conversation"
        hideLabel
        type="search"
        placeholder="Search this conversation…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {term ? (
        <p className="text-xs text-muted" role="status" data-testid="conversation-search-count">
          {shown.length === 0
            ? `No message here has “${q.trim()}”.`
            : `${shown.length} of ${items.length} ${items.length === 1 ? 'message' : 'messages'}`}
        </p>
      ) : null}
    </div>
  );
  return { box, shown };
}

function Conversation({
  thread,
  onChanged,
  onNotice,
}: {
  thread: MessageThread;
  onChanged: () => void;
  onNotice: (t: string, tone: 'success' | 'error') => void;
}) {
  const timeZone = useFirmZone();
  // M27 (Messaging Review 2): the open conversation keeps itself current (new replies, and
  // Delivered turning Read when the client opens it) without a manual refresh.
  const detail = useQuery({
    queryKey: [...KEY, 'thread', thread.id],
    queryFn: () => api.messages.get(thread.id),
    refetchInterval: CONVERSATION_REFRESH_MS,
  });
  const [body, setBody] = useState('');
  // M26: a template or emoji goes in at the cursor; typed text is never replaced.
  const caret = useCaret();
  const [files, setFiles] = useState<ChosenFile[]>([]);
  const [busy, setBusy] = useState(false);
  const choices = useEmailChoices(thread.client.id);
  const d = detail.data;
  const find = useConversationSearch(d?.messages ?? []);
  // Only a client's message can be marked unread for the firm.
  const fromClient = d?.messages.some((m) => m.direction === 'CLIENT_TO_FIRM') ?? false;
  const run = (call: () => Promise<unknown>) =>
    void call()
      .then(onChanged)
      .catch((e: unknown) => onNotice(errorMessage(e), 'error'));
  const send = async () => {
    // M22: files may go without text (the message then says what was sent).
    if (!body.trim() && files.length === 0) return;
    if (choices.problem(files)) return;
    setBusy(true);
    try {
      await api.messages.send(thread.id, {
        ...(body.trim() ? { body: body.trim() } : {}),
        ...(files.length ? { documentIds: files.map((f) => f.documentId) } : {}),
        ...(choices.delivery ? { delivery: choices.delivery } : {}),
      });
      setBody('');
      setFiles([]);
      choices.reset();
      await detail.refetch();
      onChanged();
    } catch (e) {
      onNotice(errorMessage(e), 'error');
    }
    setBusy(false);
  };
  return (
    <section
      className={`${card} flex flex-col gap-3`}
      aria-label="Conversation"
      data-testid="conversation"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-divider pb-3">
        <span className="flex min-w-0 items-center gap-3">
          <Avatar name={thread.client.displayName} size="lg" />
          <span className="min-w-0">
            <span className="block truncate font-display text-xl font-bold text-heading">
              {thread.client.displayName}
            </span>
            <span className="block truncate text-xs text-muted">{thread.subject}</span>
          </span>
        </span>
        <span className="flex gap-2">
          {thread.unreadCount > 0 ? (
            <button
              type="button"
              className={`${subtle} min-h-9`}
              onClick={() => run(() => api.messages.markRead(thread.id))}
            >
              Mark read
            </button>
          ) : fromClient ? (
            <button
              type="button"
              className={`${subtle} min-h-9`}
              onClick={() => run(() => api.messages.markUnread(thread.id))}
            >
              Mark unread
            </button>
          ) : null}
          <button
            type="button"
            className={`${subtle} min-h-9`}
            onClick={() =>
              run(() => api.messages.update(thread.id, { repliesEnabled: !thread.repliesEnabled }))
            }
          >
            {thread.repliesEnabled ? 'Close replies' : 'Allow replies'}
          </button>
        </span>
      </header>
      {detail.isError ? (
        <p role="alert" className={quiet}>
          This conversation is not available right now.
        </p>
      ) : null}
      {detail.isPending ? <p className={quiet}>Loading…</p> : null}
      {find.box}
      <ul className="flex max-h-120 flex-col gap-3 overflow-auto" aria-label="Messages">
        {find.shown.map((m) => {
          const mine = m.sender.kind === 'STAFF';
          return (
            <li key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
              {/* M22: files sent with no text read as a system line. */}
              {m.attachments.length > 0 &&
              m.body === filesOnlyBody(m.attachments.map((f) => f.fileName)) ? (
                <p className="text-xs text-muted italic" data-testid="files-only-line">
                  {m.body}
                </p>
              ) : (
                <p
                  className={`max-w-[85%] rounded-xl px-3 py-2 text-sm whitespace-pre-wrap ${mine ? 'bg-info-soft text-heading' : 'bg-canvas text-text'}`}
                >
                  {m.body}
                </p>
              )}
              {/* MSG-F12: the message's files, opened through Documents once checked. */}
              <MessageFiles
                files={m.attachments}
                open={(f) =>
                  f.kind === 'FILE' ? api.messages.fileDownload(f.id) : api.documents.download(f.id)
                }
              />
              <span className="mt-0.5 text-xs text-muted">
                {m.sender.name} · {day(m.createdAt, timeZone)}
                {' · '}
                <span data-testid="message-channel">
                  {m.channel === 'EMAIL' ? 'Email' : m.channel === 'SMS' ? 'Text' : 'Portal'}
                </span>
                {/* MSG-F17: a portal message is delivered once posted; read when the client
                    opens it. Payroll Review 3 (F05): an email or text shows its own delivery
                    state (Queued, Sent, Delivered, Not delivered…). */}
                {mine ? (
                  <span data-testid="message-delivery">
                    {m.readAt
                      ? ` · Read ${day(m.readAt, timeZone)}`
                      : m.channel && m.channel !== 'PORTAL' && m.deliveryStatus
                        ? ` · ${DELIVERY[m.deliveryStatus]}`
                        : ' · Delivered'}
                  </span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      <PendingMessages clientId={thread.client.id} onNotice={onNotice} />
      {/* MSG-F11: a portal message template and emoji in the reply, the text still editable. */}
      <div className="border-t border-divider pt-3" data-testid="reply-tools">
        <TemplatePicker
          kind="PORTAL_MESSAGE"
          onUse={(t) => setBody(body.trim() ? caret.insert(body, t.body) : t.body)}
        />
      </div>
      <ChosenFiles
        files={files}
        onRemove={(id) => setFiles((list) => list.filter((f) => f.documentId !== id))}
      />
      {/* Tax Returns Review 2 (Messaging): this reply's email to the client. Review 3 F05: with
          the files chosen, for the protected PDFs. */}
      <EmailChoices
        choices={choices}
        clientName={thread.client.displayName}
        files={files}
        compact
      />
      {choices.problem(files) ? (
        <p className="text-xs text-danger" role="status" data-testid="protected-pdf-problem">
          {choices.problem(files)}
        </p>
      ) : null}
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <EmojiPicker onPick={(emoji) => setBody(caret.insert(body, emoji))} />
        {/* MSG-F12: the client's own documents, or a file uploaded into them. */}
        <AttachFiles
          clientId={thread.client.id}
          clientName={thread.client.displayName}
          engagementId={thread.engagementId}
          chosen={files}
          onChange={setFiles}
        />
        <div className="min-w-0 flex-1">
          <Textarea
            label="Type a message"
            rows={2}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            {...caret.track}
          />
        </div>
        <button
          type="submit"
          aria-label="Send message"
          disabled={busy || (!body.trim() && files.length === 0) || !!choices.problem(files)}
          className="flex size-12 shrink-0 items-center justify-center rounded-control bg-gold text-on-action disabled:opacity-50"
        >
          <PaperPlaneRight aria-hidden weight="fill" className="size-5" />
        </button>
      </form>
    </section>
  );
}

/**
 * MSG-F03: a conversation with a lead. A lead has no portal, so each message went to them by
 * email or text, and the next one goes the same way, through New Message's own checks.
 */
function LeadConversation({
  thread,
  channel,
  onChannel,
  onChanged,
  onNotice,
}: {
  thread: LeadMessageThread;
  /** The reply's channel, kept by the screen so the panel's Text can choose it (MSG-F23). */
  channel: LeadMessageChannel;
  onChannel: (channel: LeadMessageChannel) => void;
  onChanged: () => void;
  onNotice: (t: string, tone: 'success' | 'error') => void;
}) {
  const timeZone = useFirmZone();
  const detail = useApiQuery([...KEY, 'lead-thread', thread.id], () =>
    api.messages.leads.get(thread.id),
  );
  const leadFind = useConversationSearch(detail.data?.messages ?? []);
  const setChannel = onChannel;
  const [body, setBody] = useState('');
  // M26: a template or emoji goes in at the cursor; typed text is never replaced.
  const caret = useCaret();
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!body.trim()) return;
    setBusy(true);
    try {
      await api.messages.leads.send(thread.id, { body: body.trim(), channel });
      setBody('');
      await detail.refetch();
      onChanged();
      onNotice(channel === 'EMAIL' ? 'Email sent.' : 'Text sent.', 'success');
    } catch (e) {
      onNotice(errorMessage(e, LEAD_SEND), 'error');
    }
    setBusy(false);
  };
  return (
    <section
      className={`${card} flex flex-col gap-3`}
      aria-label="Conversation"
      data-testid="conversation"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-divider pb-3">
        <span className="flex min-w-0 items-center gap-3">
          <Avatar name={thread.lead.displayName} size="lg" />
          <span className="min-w-0">
            <span className="block truncate font-display text-xl font-bold text-heading">
              {thread.lead.displayName}
            </span>
            <span className="block truncate text-xs text-muted">{thread.subject}</span>
          </span>
        </span>
        <span className="rounded-md bg-info-soft px-2 py-0.5 text-xs font-medium text-info">
          Lead
        </span>
      </header>
      <p className="rounded-lg bg-canvas p-3 text-xs text-muted" data-testid="lead-note">
        Leads have no portal: each message here went to them by email or text. Their answers come to
        your firm&apos;s email.
      </p>
      {detail.isError ? (
        <p role="alert" className={quiet}>
          This conversation is not available right now.
        </p>
      ) : null}
      {detail.isPending ? <p className={quiet}>Loading…</p> : null}
      {leadFind.box}
      <ul className="flex max-h-120 flex-col gap-3 overflow-auto" aria-label="Messages">
        {leadFind.shown.map((m) => (
          <li key={m.id} className="flex flex-col items-end">
            <p className="max-w-[85%] rounded-xl bg-info-soft px-3 py-2 text-sm whitespace-pre-wrap text-heading">
              {m.body}
            </p>
            <span className="mt-0.5 text-xs text-muted">
              {m.sender.name} · {day(m.createdAt, timeZone)}
              {m.channel ? (
                <>
                  {' · '}
                  <span data-testid="message-channel">
                    {m.channel === 'EMAIL' ? 'Email' : 'Text'}
                  </span>
                </>
              ) : null}
              {m.status ? ` · ${DELIVERY[m.status]}` : ''}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-3 border-t border-divider pt-3" data-testid="reply-tools">
        <label className="flex flex-col gap-1 text-sm font-semibold text-heading">
          Send as
          <select
            className={select}
            value={channel}
            onChange={(e) => setChannel(e.target.value as LeadMessageChannel)}
          >
            <option value="EMAIL">Email</option>
            <option value="SMS">Text message</option>
          </select>
        </label>
        <TemplatePicker
          key={channel}
          kind={TEMPLATE_KIND[channel]}
          onUse={(t) => {
            const text = channel === 'EMAIL' ? plainText(t.body) : t.body;
            setBody(body.trim() ? caret.insert(body, text) : text);
          }}
        />
      </div>
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <EmojiPicker onPick={(emoji) => setBody(caret.insert(body, emoji))} />
        <div className="min-w-0 flex-1">
          <Textarea
            label="Type a message"
            rows={2}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            {...caret.track}
          />
        </div>
        <button
          type="submit"
          aria-label="Send message"
          disabled={busy || !body.trim()}
          className="flex size-12 shrink-0 items-center justify-center rounded-control bg-gold text-on-action disabled:opacity-50"
        >
          <PaperPlaneRight aria-hidden weight="fill" className="size-5" />
        </button>
      </form>
    </section>
  );
}

/** The lead beside their conversation: Open Lead, and how to reach them. */
function LeadPanel({ lead, onText }: { lead: LeadThreadContact; onText: () => void }) {
  return (
    <aside className={`${card} flex flex-col gap-4`} aria-label="Lead" data-testid="contact-panel">
      <div className="flex items-center gap-3">
        <Avatar name={lead.displayName} size="xl" />
        <div className="min-w-0">
          <p className="truncate font-display text-xl font-bold text-heading">{lead.displayName}</p>
          {/* Back returns to this thread (MSG-F08). */}
          <OriginLink href={`/leads/${lead.id}`} className="text-sm font-medium text-link">
            Open Lead
          </OriginLink>
        </div>
      </div>
      <div className="grid grid-cols-4 gap-2 text-center text-xs font-medium text-heading">
        {/* MSG-F23: Text, only where a text can go; otherwise off with the reason. Schedule
            stays last, as the design draws it. */}
        <span className="order-last flex">
          <a
            href="/calendar"
            className="flex w-full flex-col items-center gap-1 rounded-lg border border-divider p-2 hover:bg-canvas"
          >
            <CalendarBlank aria-hidden weight="fill" className="size-5 text-action" /> Schedule
          </a>
        </span>
        {[
          { label: 'Call', icon: Phone, href: lead.phone ? `tel:${lead.phone}` : undefined },
          { label: 'Email', icon: Envelope, href: lead.email ? `mailto:${lead.email}` : undefined },
        ].map((a) =>
          a.href ? (
            <a
              key={a.label}
              href={a.href}
              className="flex flex-col items-center gap-1 rounded-lg border border-divider p-2 hover:bg-canvas"
            >
              <a.icon aria-hidden weight="fill" className="size-5 text-action" /> {a.label}
            </a>
          ) : (
            <span
              key={a.label}
              className="flex flex-col items-center gap-1 rounded-lg border border-divider p-2 opacity-50"
            >
              <a.icon aria-hidden weight="fill" className="size-5 text-action" /> {a.label}
            </span>
          ),
        )}
        <TextAction person={{ kind: 'LEAD', id: lead.id }} onText={onText} />
      </div>
      <section aria-label="Contact information">
        <h3 className="mb-1 font-display text-lg font-bold text-heading">Contact Information</h3>
        <dl className="flex flex-col gap-1 text-sm">
          <div className="flex gap-2">
            <dt className="sr-only">Phone</dt>
            <dd>{lead.phone ?? '—'}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="sr-only">Email</dt>
            <dd className="break-all">{lead.email ?? '—'}</dd>
          </div>
        </dl>
      </section>
    </aside>
  );
}

function ContactPanel({
  thread,
  onChanged,
  onNotice,
  onOpenThread,
}: {
  thread: MessageThread;
  onChanged: () => void;
  onNotice: (text: string, tone: 'success' | 'error') => void;
  onOpenThread: (threadId: string) => void;
}) {
  const timeZone = useFirmZone();
  const clientId = thread.client.id;
  const name = thread.client.displayName;
  const qc = useQueryClient();
  const client = useApiQuery([...KEY, 'client', clientId], () => api.clients.get(clientId));
  const notes = useApiQuery([...KEY, 'notes', clientId], () => api.clientNotes.list(clientId));
  // MSG-F19: the client's own tags (the firm's one list), shown with a clear empty state.
  const tags = useApiQuery(clientTagsKey(clientId), () => api.clients.tags(clientId));
  const [editTags, setEditTags] = useState(false);
  const [note, setNote] = useState('');
  const [adding, setAdding] = useState(false);
  const c = client.data;
  const addr = c
    ? [c.profile.address.city, c.profile.address.state].filter(Boolean).join(', ')
    : '';
  return (
    <aside
      className={`${card} flex flex-col gap-4`}
      aria-label="Client"
      data-testid="contact-panel"
    >
      <div className="flex items-center gap-3">
        <Avatar name={name} size="xl" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-xl font-bold text-heading">{name}</p>
          {/* D7: Open Client is the way to edit; Back returns to this thread (MSG-F08). */}
          <OriginLink href={`/clients/${clientId}`} className="text-sm font-medium text-link">
            Open Client
          </OriginLink>
        </div>
        {/* MSG-F22: the three-dot Thread Actions beside the client card. */}
        <ThreadActions thread={thread} onChanged={onChanged} onNotice={onNotice} />
      </div>
      <div className="grid grid-cols-4 gap-2 text-center text-xs font-medium text-heading">
        {/* MSG-F20: Schedule opens the appointment form with this client chosen (SH6); its
            Back or Cancel returns to this conversation. */}
        <OriginLink
          href={`/calendar/new?clientId=${clientId}`}
          className="order-last flex flex-col items-center gap-1 rounded-lg border border-divider p-2 hover:bg-canvas"
          data-testid="contact-schedule"
        >
          <CalendarBlank aria-hidden weight="fill" className="size-5 text-action" /> Schedule
        </OriginLink>
        {[
          { label: 'Call', icon: Phone, href: c?.phone ? `tel:${c.phone}` : undefined },
          { label: 'Email', icon: Envelope, href: c?.email ? `mailto:${c.email}` : undefined },
        ].map((a) =>
          a.href ? (
            <a
              key={a.label}
              href={a.href}
              className="flex flex-col items-center gap-1 rounded-lg border border-divider p-2 hover:bg-canvas"
            >
              <a.icon aria-hidden weight="fill" className="size-5 text-action" /> {a.label}
            </a>
          ) : (
            <span
              key={a.label}
              className="flex flex-col items-center gap-1 rounded-lg border border-divider p-2 opacity-50"
            >
              <a.icon aria-hidden weight="fill" className="size-5 text-action" /> {a.label}
            </span>
          ),
        )}
        {/* MSG-F23: Text, off with the reason (texts go to leads only). */}
        <TextAction person={{ kind: 'CLIENT', id: clientId }} />
      </div>
      <section aria-label="Contact information">
        <h3 className="mb-1 font-display text-lg font-bold text-heading">Contact Information</h3>
        {client.isError ? (
          <p className={quiet}>Contact details are not available right now.</p>
        ) : null}
        <dl className="flex flex-col gap-1 text-sm">
          <div className="flex gap-2">
            <dt className="sr-only">Phone</dt>
            <dd>{c?.phone ?? '—'}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="sr-only">Email</dt>
            <dd className="break-all">{c?.email ?? '—'}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="sr-only">Location</dt>
            <dd>{addr || '—'}</dd>
          </div>
        </dl>
      </section>
      <section aria-label="Client details" data-testid="client-details">
        <h3 className="mb-1 font-display text-lg font-bold text-heading">Client Details</h3>
        <dl className="flex flex-col gap-2 text-sm">
          <div className="flex justify-between gap-2">
            <dt className="text-muted">Client Since</dt>
            <dd className="text-heading">
              {c
                ? new Date(c.createdAt).toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                  })
                : '—'}
            </dd>
          </div>
          {/* MSG-F19: the client's tags and assigned staff member, as they are; nothing made up. */}
          <div className="flex items-start justify-between gap-2">
            <dt className="text-muted">Tags</dt>
            <dd className="flex flex-wrap justify-end gap-1" data-testid="client-tags">
              {tags.isError ? (
                <span className="text-muted">Not available right now</span>
              ) : tags.isPending ? (
                <span className="text-muted">Loading…</span>
              ) : (tags.data?.tags ?? []).length === 0 ? (
                <span className="text-muted">No tags yet</span>
              ) : (
                (tags.data?.tags ?? []).map((t) => (
                  <span
                    key={t}
                    className="rounded-md bg-info-soft px-2 py-0.5 text-xs font-medium text-info"
                  >
                    {t}
                  </span>
                ))
              )}
              <button
                type="button"
                aria-label={`Edit tags of ${name}`}
                onClick={() => setEditTags(true)}
                className="inline-flex size-6 items-center justify-center rounded-md bg-warning-soft text-heading hover:opacity-80"
              >
                <Plus aria-hidden weight="bold" className="size-3.5" />
              </button>
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-muted">Assigned Staff</dt>
            <dd className="text-right text-heading" data-testid="client-assigned">
              {c ? (c.assignedTo?.name ?? 'Unassigned') : '—'}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-muted">Conversation Owner</dt>
            <dd className="text-right text-heading" data-testid="thread-owner">
              {thread.assignedTo?.name ?? 'Unassigned'}
            </dd>
          </div>
        </dl>
        {thread.mutedByMe ? (
          <p className="mt-2 text-xs text-muted" data-testid="thread-muted">
            Muted: you get no alerts for this conversation. Its messages still arrive.
          </p>
        ) : null}
      </section>
      {/* MSG-F18: the client's latest records, before Notes as in the design. */}
      <RecentActivity threadId={thread.id} onOpenThread={onOpenThread} />
      {editTags ? (
        <ClientTagsDialog
          clientId={clientId}
          name={name}
          onClose={() => setEditTags(false)}
          onDone={() => {
            setEditTags(false);
            onNotice('Tags saved.', 'success');
          }}
        />
      ) : null}
      <section aria-label="Notes" data-testid="contact-notes">
        <div className="mb-1 flex items-center justify-between">
          <h3 className="font-display text-lg font-bold text-heading">Notes</h3>
          <button
            type="button"
            className="text-sm font-medium text-link"
            onClick={() => setAdding(!adding)}
          >
            + Add Note
          </button>
        </div>
        {adding ? (
          <form
            className="mb-2 flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void api.clientNotes.create(clientId, { body: note.trim() }).then(() => {
                setNote('');
                setAdding(false);
                return qc.invalidateQueries({ queryKey: [...KEY, 'notes', clientId] });
              });
            }}
          >
            <Textarea
              label="New note"
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <Button type="submit" disabled={!note.trim()}>
              Save Note
            </Button>
          </form>
        ) : null}
        {notes.data?.length === 0 ? <p className={quiet}>No notes yet.</p> : null}
        <ul className="flex flex-col gap-2">
          {(notes.data ?? []).slice(0, 3).map((n) => (
            <li key={n.id} className="rounded-lg bg-warning-soft p-2 text-sm text-heading">
              <p className="whitespace-pre-wrap">{n.body}</p>
              <p className="mt-1 text-xs text-muted">
                {n.author.name} · {day(n.createdAt, timeZone)}
              </p>
            </li>
          ))}
        </ul>
      </section>
    </aside>
  );
}

/**
 * New Message (SH5): to a client chosen here, or the client a workspace opened Messages for, with
 * the service as the subject to start from. Nothing is sent until Send Message. Tax Returns can
 * open it in place from a return (TX-F05).
 */
export function NewMessageDialog({
  clientId: initialClientId,
  clientName,
  subject: initialSubject,
  onClose,
  onSent,
}: {
  clientId?: string;
  clientName?: string;
  subject?: string;
  onClose: () => void;
  onSent: (t: MessageThread) => void;
}) {
  const clients = useApiQuery([...KEY, 'clients'], () => api.clients.list({ limit: 100 }));
  const [clientId, setClientId] = useState(initialClientId ?? '');
  const [subject, setSubject] = useState(initialSubject ?? '');
  const listed = clients.data?.items ?? [];
  const options = [
    ...(initialClientId && clientName && !listed.some((c) => c.id === initialClientId)
      ? [{ id: initialClientId, displayName: clientName }]
      : []),
    ...listed,
  ];
  const [body, setBody] = useState('');
  // Templates M08: the shared Portal Message template the words came from, recorded on send.
  const [template, setTemplate] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const choices = useEmailChoices(clientId || undefined);
  // M21 (Messaging Review 2): closing with unsaved text asks first.
  const [leaving, setLeaving] = useState(false);
  const unsaved = body.trim() !== '' || subject !== (initialSubject ?? '');
  const close = () => (unsaved ? setLeaving(true) : onClose());
  return (
    <>
      <LeaveDialog open={leaving} onStay={() => setLeaving(false)} onLeave={onClose} />
      <Modal
        open={!leaving}
        title="New Message"
        subtitle="Start a conversation with a client."
        onClose={close}
        footer={
          <>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              disabled={busy || !clientId || !subject.trim() || !body.trim()}
              onClick={async () => {
                setBusy(true);
                try {
                  const t = await api.messages.create(clientId, {
                    subject: subject.trim(),
                    body: body.trim(),
                    ...(template ? { templateId: template.id } : {}),
                    ...(choices.delivery ? { delivery: choices.delivery } : {}),
                  });
                  onSent(t);
                } catch (e) {
                  setError(errorMessage(e));
                  setBusy(false);
                }
              }}
            >
              Send Message
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3" data-testid="new-message">
          <label className="flex flex-col gap-1 text-sm font-medium text-heading">
            To
            <select
              aria-label="To"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              className="min-h-10 rounded-control border border-border bg-surface px-3 text-sm font-normal text-text"
            >
              <option value="">
                {clients.isError ? 'Clients are not available' : 'Choose a client…'}
              </option>
              {options.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.displayName}
                </option>
              ))}
            </select>
          </label>
          <Input label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
          {/* Templates M08: the firm's shared Portal Message templates, filled for this client and
              reviewed first; the words stay editable and the template is not changed. */}
          <div className="flex flex-wrap items-center gap-3">
            <SharedTemplatePicker
              kind="PORTAL_MESSAGE"
              context={clientId ? { clientId } : {}}
              target="new-message"
              channel="Client portal message"
              maxLength={10_000}
              onPick={(p) => {
                setBody(p.text);
                if (p.subject) setSubject(p.subject);
                setTemplate({ id: p.templateId, name: p.name });
              }}
            />
            {template ? (
              <span className="text-sm text-muted" data-testid="new-message-template">
                From the template {template.name}
              </span>
            ) : null}
          </div>
          <Textarea
            label="Message"
            rows={5}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <EmailChoices choices={choices} />
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
