'use client';

import { notificationLink } from '@firmivra/types';
import { dateTime } from '../esign/format';
import { useFirmTimeZone } from '../../app/firm/(workspace)/intake-forms/_components/expiry';
import { Drawer, Skeleton } from '@firmivra/ui';
import {
  Bell,
  ChatCircleText,
  EnvelopeSimple,
  MagnifyingGlass,
  Phone,
  Plus,
  Question,
  WarningCircle,
  type Icon,
} from '@phosphor-icons/react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { api } from '../../lib/api';
import { COMPANY } from '../../lib/company';
import { errorMessage } from '../../lib/errors';
import { withOrigin } from '../../lib/origin';
import { useApiQuery } from '../../lib/query';

const popover =
  'absolute right-0 z-30 mt-2 rounded-card border border-border bg-surface p-2 shadow-card';

/**
 * Opens its panel on click (the bell, + New). Closes on Escape (focus back on the button), a choice,
 * a click or tab elsewhere and a route change; arrow keys, Home and End move through the items
 * (Octavia's Q10).
 */
function Popover({
  trigger,
  children,
}: {
  trigger: (open: boolean) => ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  const [path, setPath] = useState(pathname);
  if (path !== pathname) {
    setPath(pathname);
    setOpen(false);
  }
  useEffect(() => {
    if (!open) return;
    rootRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (event: MouseEvent) =>
      rootRef.current && !rootRef.current.contains(event.target as Node) && setOpen(false);
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  function key(event: React.KeyboardEvent) {
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
      return;
    }
    const all = [...(rootRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const move = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (move !== undefined && all.length) {
      event.preventDefault();
      all[(move + all.length) % all.length]?.focus();
    }
  }
  return (
    <div
      ref={rootRef}
      className="relative"
      onKeyDown={key}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="block rounded-control"
      >
        {trigger(open)}
      </button>
      {open ? (
        // On a phone the panel spans the screen under the header, so it is never cut off at the
        // left (Dashboard Review 3, the bell at 390 px).
        <div
          role="menu"
          onClick={() => setOpen(false)}
          className={`${popover} max-sm:fixed max-sm:inset-x-4 max-sm:top-16`}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

const SEARCH_LABEL = 'Search clients, locations, or team members';
/** For those who do not manage the team: clients are all it finds. */
const CLIENT_SEARCH_LABEL = 'Search clients';
/** Results show from this many typed characters. */
const MIN_SEARCH = 2;

/** The typed text, once it has been still for a moment (one request per pause, not per key). */
function useSettled(text: string, ms = 250) {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), ms);
    return () => clearTimeout(timer);
  }, [text, ms]);
  return settled;
}

function ResultGroup({
  title,
  query,
  rows,
}: {
  title: string;
  query: { isPending: boolean; isError: boolean };
  rows: { id: string; href: string; name: string; detail: string | null }[];
}) {
  return (
    <section aria-label={title} className="py-1">
      <h3 className="px-3 py-1 text-xs font-semibold uppercase text-muted">{title}</h3>
      {query.isPending ? (
        <Skeleton className="mx-3 my-2 h-8" />
      ) : query.isError ? (
        <p className="px-3 py-2 text-sm text-muted">Could not search {title.toLowerCase()} now.</p>
      ) : rows.length === 0 ? (
        <p className="px-3 py-2 text-sm text-muted">No matches.</p>
      ) : (
        rows.map((row) => (
          <Link
            key={row.id}
            href={row.href}
            className="block rounded-control px-3 py-2 hover:bg-canvas focus-visible:bg-canvas"
          >
            <span className="block truncate text-sm font-medium text-heading">{row.name}</span>
            {row.detail ? (
              <span className="block truncate text-xs text-muted">{row.detail}</span>
            ) : null}
          </Link>
        ))
      )}
    </section>
  );
}

/**
 * Header search (Settings review, Overview item 7): clients, and team members for those who manage
 * the team, as you type; each result opens its record. Enter opens the clients list with the text.
 * OV-7: offices too, for those who manage them; a result opens the office's profile on Locations.
 */
export function FirmSearch({ team }: { team: boolean }) {
  const router = useRouter();
  const panelId = useId();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const term = useSettled(text.trim());
  const ready = term.length >= MIN_SEARCH;
  const clients = useQuery({
    queryKey: ['header-search', 'clients', term],
    queryFn: () => api.clients.list({ search: term, limit: 5 }),
    enabled: ready,
    placeholderData: keepPreviousData,
  });
  const people = useQuery({
    queryKey: ['header-search', 'team', term],
    queryFn: () => api.staff.list({ search: term, pageSize: 10 }),
    enabled: ready && team,
    placeholderData: keepPreviousData,
  });
  const locations = useQuery({
    queryKey: ['header-search', 'locations', term],
    queryFn: () => api.locations.list({ search: term, limit: 5 }),
    enabled: ready && team,
    placeholderData: keepPreviousData,
  });
  const shown = open && ready;
  const label = team ? SEARCH_LABEL : CLIENT_SEARCH_LABEL;
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        setOpen(false);
        const typed = text.trim();
        router.push(typed ? `/clients?search=${encodeURIComponent(typed)}` : '/clients');
      }}
      onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
      className="relative flex h-10 w-full min-w-0 max-w-xl flex-1 items-center gap-2 rounded-control border border-border bg-canvas px-3 text-sm text-muted"
    >
      <MagnifyingGlass aria-hidden weight="fill" className="size-5 shrink-0" />
      <input
        name="q"
        type="search"
        maxLength={100}
        autoComplete="off"
        placeholder={`${label}…`}
        aria-label={label}
        aria-expanded={shown}
        aria-controls={panelId}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        className="min-h-0 w-full bg-transparent text-text outline-none"
      />
      {shown ? (
        <div
          id={panelId}
          role="region"
          aria-label="Search results"
          className={`${popover} left-0 top-full max-h-[70vh] w-full min-w-72 overflow-y-auto`}
        >
          <ResultGroup
            title="Clients"
            query={clients}
            rows={(clients.data?.items ?? []).map((client) => ({
              id: client.id,
              href: `/clients/${client.id}`,
              name: client.displayName,
              detail: client.email,
            }))}
          />
          {team ? (
            <ResultGroup
              title="Team members"
              query={people}
              rows={(people.data?.items ?? []).slice(0, 5).map((person) => ({
                id: person.id,
                href: `/team/${person.id}`,
                name: person.name,
                detail: person.jobTitle ?? person.email,
              }))}
            />
          ) : null}
          {team ? (
            <ResultGroup
              title="Locations"
              query={locations}
              rows={(locations.data?.items ?? []).map((loc) => ({
                id: loc.id,
                href: `/settings/locations?location=${loc.id}`,
                name: loc.name,
                detail: loc.addressLine1 ?? loc.city ?? null,
              }))}
            />
          ) : null}
          <button
            type="submit"
            className="mt-1 block w-full rounded-control border-t border-divider px-3 py-2 text-left text-sm font-medium text-link hover:bg-canvas"
          >
            See all clients matching “{term}”
          </button>
        </div>
      ) : null}
    </form>
  );
}

/** "+ New": a menu of places where something new is created; opening it creates nothing. */
export function NewMenu({ links }: { links: readonly { label: string; href: string }[] }) {
  const router = useRouter();
  /**
   * Dashboard Review Two B11 (decided Nov 18): an item that leaves the current page keeps the way
   * back to it (`from=`, read at the click so a dashboard's periods come along); one for the page
   * already open adds nothing. A click with a modifier key opens the plain link.
   */
  const open = (event: ReactMouseEvent<HTMLAnchorElement>, href: string) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    const here = `${window.location.pathname}${window.location.search}`;
    if (href.split('?')[0] === window.location.pathname) return;
    event.preventDefault();
    router.push(withOrigin(href, here));
  };
  return (
    <Popover
      trigger={() => (
        // On phones only the plus shows; the name stays for screen readers.
        <span className="flex min-h-9 items-center gap-1 rounded-control bg-gold px-3 py-2 text-sm font-semibold text-heading hover:brightness-95 sm:px-4">
          <Plus aria-hidden weight="bold" className="size-4" />
          <span className="sr-only sm:not-sr-only">New</span>
          <ChevronDown aria-hidden className="hidden size-4 sm:block" />
        </span>
      )}
    >
      {links.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          onClick={(event) => open(event, link.href)}
          role="menuitem"
          className="block whitespace-nowrap rounded-control px-4 py-2 text-sm text-text hover:bg-canvas"
        >
          {link.label}
        </Link>
      ))}
    </Popover>
  );
}

/** M23: how many of the latest notifications the bell lists (the list scrolls). */
const BELL_LIMIT = 20;

/** The bell: the unread count and the latest notifications. */
export function FirmBell() {
  // M23 (Messaging Review 2): more than five, in a list that scrolls, with Mark All Read.
  const list = useApiQuery(['notifications', 'bell'], () =>
    api.notifications.list({ limit: BELL_LIMIT }),
  );
  const unread = list.data?.unreadCount ?? 0;
  const zone = useFirmTimeZone();
  const qc = useQueryClient();
  // Dashboard Review 3 (R02, refs N2): opening the list marks nothing read; opening one notice
  // marks only that one, and Mark All Read is the only way to clear them all. The history stays.
  const [markingAll, setMarkingAll] = useState(false);
  const markAllRead = () => {
    setMarkingAll(true);
    void api.notifications
      .markAllRead()
      .then(() => qc.invalidateQueries({ queryKey: ['notifications'] }))
      .finally(() => setMarkingAll(false));
  };
  const markOneRead = (item: { id: string; readAt: string | null }) => {
    if (item.readAt) return;
    void api.notifications
      .markRead(item.id)
      .then(() => qc.invalidateQueries({ queryKey: ['notifications'] }))
      .catch(() => undefined);
  };
  return (
    <Popover
      trigger={() => (
        <span className="relative block rounded-control p-2 text-text hover:bg-canvas">
          <Bell aria-hidden weight="fill" className="size-6" />
          <span className="sr-only">Notifications{unread ? `, ${unread} unread` : ''}</span>
          {unread ? (
            <span
              aria-hidden
              className="absolute -right-0.5 -top-0.5 min-w-5 rounded-pill bg-danger px-1 text-center text-xs font-semibold text-on-action"
            >
              {unread}
            </span>
          ) : null}
        </span>
      )}
    >
      <div className="w-full sm:w-80">
        <div className="flex items-center justify-between gap-2 border-b border-divider px-3 py-2">
          <span className="text-sm font-semibold text-heading">Notifications</span>
          <button
            type="button"
            className="text-xs font-semibold text-link hover:underline disabled:text-muted disabled:no-underline"
            disabled={unread === 0 || markingAll}
            onClick={markAllRead}
          >
            Mark All Read
          </button>
        </div>
        <div className="max-h-[60vh] overflow-y-auto" data-testid="bell-list">
          {list.isPending ? (
            <Skeleton className="m-3 h-10" />
          ) : list.isError ? (
            <p className="px-3 py-2 text-sm text-danger">
              We couldn&apos;t load your notifications.
            </p>
          ) : list.data.items.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted">You&apos;re all caught up.</p>
          ) : (
            list.data.items.map((item) => {
              const href = notificationLink(item.target, { site: 'firm' });
              const body = (
                <>
                  <span className={`block text-sm text-text ${item.readAt ? '' : 'font-semibold'}`}>
                    {item.title}
                  </span>
                  <span className="line-clamp-2 text-xs text-muted">{item.body}</span>
                  <time dateTime={item.createdAt} className="block text-xs text-muted">
                    {dateTime(item.createdAt, zone)}
                  </time>
                </>
              );
              return href ? (
                <Link
                  key={item.id}
                  href={href}
                  role="menuitem"
                  data-testid="bell-item"
                  onClick={() => markOneRead(item)}
                  className="block rounded-control px-3 py-2 hover:bg-canvas"
                >
                  {body}
                </Link>
              ) : (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  data-testid="bell-item"
                  onClick={() => markOneRead(item)}
                  className="block w-full rounded-control px-3 py-2 text-left hover:bg-canvas"
                >
                  {body}
                </button>
              );
            })
          )}
        </div>
      </div>
    </Popover>
  );
}

/** The "?" button: opens the Help & Support panel. */
export function HelpButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Help & Support"
      className="rounded-control p-2 text-text hover:bg-canvas"
    >
      <Question aria-hidden weight="fill" className="size-6" />
    </button>
  );
}

function HelpOption({
  icon: Glyph,
  title,
  body,
  href,
}: {
  icon: Icon;
  title: string;
  body: string;
  href: string;
}) {
  return (
    <a
      href={href}
      className="flex items-start gap-3 rounded-card border border-border p-4 hover:bg-canvas"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-info-soft text-action">
        <Glyph aria-hidden weight="fill" className="size-5" />
      </span>
      <span>
        <span className="block font-semibold text-heading">{title}</span>
        <span className="block text-sm text-text">{body}</span>
      </span>
    </a>
  );
}

/**
 * Common questions, each answered with where the app does it (D2). Only pages that exist.
 */
const FAQ: { q: string; a: string }[] = [
  {
    q: 'How do clients get access to the portal?',
    a: "They create an account on your portal's sign-up page (while sign-up is on in Settings > Client Portal), and an Owner or Admin approves them in Clients > Sign-ups.",
  },
  {
    q: 'How do I request documents from a client?',
    a: 'In Documents, open Document Requests and choose New Request.',
  },
  {
    q: 'How do I change what clients see in the portal?',
    a: 'Settings > Client Portal: the heading and welcome message, client sign-up, and which portal tabs are on.',
  },
  {
    q: 'Who can see a client’s records?',
    a: 'Owners and Admins see every client; Staff see the clients assigned to them.',
  },
];

/** Help & Support's in-app message (D2): nothing is sent until Send. */
function SupportMessageForm() {
  const pathname = usePathname();
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [sent, setSent] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const subjectId = useId();
  const messageId = useId();
  if (sent !== null) {
    return (
      <div role="status" className="flex flex-col gap-2 text-sm text-text">
        <p>
          Message sent. It is ticket #{sent} in the Firmivra support queue; the team replies to you.
        </p>
        <button
          type="button"
          className="w-fit text-link underline"
          onClick={() => {
            setSent(null);
            setSubject('');
            setMessage('');
            setRequestId(crypto.randomUUID());
          }}
        >
          Write another message
        </button>
      </div>
    );
  }
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!subject.trim() || !message.trim()) {
          setError('Enter a subject and your message.');
          return;
        }
        setPending(true);
        setError(null);
        // The page's path only: nothing typed in a search travels.
        api.supportMessages
          .send({ requestId, subject, message, page: pathname })
          .then((r) => setSent(r.number))
          .catch((err: unknown) => setError(`${errorMessage(err)} Your message is kept.`))
          .finally(() => setPending(false));
      }}
    >
      <label htmlFor={subjectId} className="text-sm font-medium text-heading">
        Subject
      </label>
      <input
        id={subjectId}
        value={subject}
        maxLength={120}
        onChange={(e) => setSubject(e.target.value)}
        className="min-h-10 rounded-control border border-control-border bg-surface px-3 text-sm"
      />
      <label htmlFor={messageId} className="text-sm font-medium text-heading">
        Message
      </label>
      <textarea
        id={messageId}
        value={message}
        maxLength={4000}
        rows={4}
        onChange={(e) => setMessage(e.target.value)}
        className="rounded-control border border-control-border bg-surface px-3 py-2 text-sm"
      />
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="min-h-10 w-fit rounded-control bg-action px-4 text-sm font-semibold text-on-action hover:bg-action-hover disabled:bg-disabled disabled:text-disabled-text"
      >
        {pending ? 'Sending…' : 'Send Message'}
      </button>
    </form>
  );
}

/**
 * The shared Help & Support slide-out (Settings review, Overview item 8; Octavia's dashboard
 * review of Oct 25, D2), from the "?" button and the account menu. Only channels that exist show:
 * an in-app message (a ticket in Firmivra's support queue), Firmivra's phone (no hours are kept,
 * so none are promised), the support email, Report a Problem (with the firm and the page's path,
 * no query), and the common questions. There is no live chat to offer. Opening it sends nothing.
 */
export function HelpSupportPanel({
  open,
  onClose,
  email,
  firmName,
}: {
  open: boolean;
  onClose: () => void;
  email: string;
  firmName: string;
}) {
  const pathname = usePathname();
  const report = new URLSearchParams({
    subject: 'Report a Problem',
    body: `Firm: ${firmName}\nPage: ${pathname}\n\nWhat happened:\n`,
  })
    .toString()
    .replace(/\+/g, '%20');
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Help & Support"
      subtitle="Reach the Firmivra team."
    >
      <div className="flex flex-col gap-3">
        <section
          aria-labelledby="help-message-title"
          className="flex flex-col gap-3 rounded-card border border-border p-4"
        >
          <div className="flex items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-info-soft text-action">
              <ChatCircleText aria-hidden weight="fill" className="size-5" />
            </span>
            <span>
              <span id="help-message-title" className="block font-semibold text-heading">
                Send a Support Message
              </span>
              <span className="block text-sm text-text">
                Write to the Firmivra team from here. Nothing is sent until you press Send.
              </span>
            </span>
          </div>
          <SupportMessageForm />
        </section>
        <HelpOption
          icon={Phone}
          title="Call Firmivra"
          body={`Talk to the Firmivra team at ${COMPANY.phone}.`}
          href={`tel:${COMPANY.phone.replace(/[^\d+]/g, '')}`}
        />
        <HelpOption
          icon={EnvelopeSimple}
          title="Contact Support"
          body={`Email the Firmivra support team at ${email}.`}
          href={`mailto:${email}`}
        />
        <HelpOption
          icon={WarningCircle}
          title="Report a Problem"
          // Octavia's D3, word for word. Attachments are the user's to add in their own email.
          body="Describe what went wrong. Your firm name and affected page will be included in the report."
          href={`mailto:${email}?${report}`}
        />
        <section aria-labelledby="help-faq-title" className="flex flex-col gap-2">
          <h3 id="help-faq-title" className="font-semibold text-heading">
            Common Questions
          </h3>
          {FAQ.map(({ q, a }) => (
            <details key={q} className="rounded-card border border-border p-3">
              <summary className="cursor-pointer text-sm font-medium text-heading">{q}</summary>
              <p className="mt-2 text-sm text-text">{a}</p>
            </details>
          ))}
        </section>
      </div>
    </Drawer>
  );
}

/**
 * The strip under every page: the firm's logo for light backgrounds, or its name, on the left and
 * the links that have pages on the right (only Support has one so far).
 */
export function FirmFooter({
  name,
  logoUrl,
  supportEmail,
}: {
  name: string;
  logoUrl: string | null;
  supportEmail: string;
}) {
  return (
    <footer className="flex min-h-[72px] flex-wrap items-center justify-between gap-3 border-t border-border bg-surface px-4 py-4 md:px-6">
      {logoUrl ? (
        <Image
          unoptimized
          src={logoUrl}
          alt={name}
          width={270}
          height={36}
          className="block h-9 w-auto max-w-[270px] object-contain object-left"
        />
      ) : (
        <p className="font-semibold text-heading">{name}</p>
      )}
      <a href={`mailto:${supportEmail}`} className="text-sm font-medium text-link">
        Support
      </a>
    </footer>
  );
}
