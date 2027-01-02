'use client';

import {
  CONTENT_FONTS,
  ApiRequestError,
  TEMPLATE_ATTACHMENT_ACCEPT,
  TEMPLATE_ATTACHMENT_MAX_BYTES,
  type CommunicationDetail,
  type CommunicationRow,
  smsCountText,
  type MessageTemplateKind,
} from '@firmivra/types';
import {
  Button,
  FileDropzone,
  Input,
  Modal,
  Radio,
  RichTextEditor,
  Select,
  Textarea,
  Toast,
} from '@firmivra/ui';
import {
  ArrowLeft,
  CheckCircle,
  Info,
  FileText,
  Trash,
  UsersThree,
  Warning,
  XCircle,
} from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type MouseEvent } from 'react';
import { useFirm } from '../../../../../components/firm-context';
import { useMe } from '../../../../../components/signed-in';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { zonedInputDateTime, zonedInputToIso } from '../../../../../lib/firm-zone';
import { ORIGIN_PARAM, safeOrigin, withOrigin } from '../../../../../lib/origin';
import { useApiQuery } from '../../../../../lib/query';
import { refusedFiles } from '../../../../../lib/refused-files';
import { useUnsavedChanges } from '../../../../../lib/unsaved';
import { uploadFile } from '../../../../../lib/upload';
import { HtmlFrame } from '../../templates/_components/html-preview';
import { IMAGE_SIZING, useContentImages } from '../../templates/_components/content-tools';
import { AnnouncementViewSwitch } from './announcement-previews';
import { announcementHtml, type AnnouncementView } from './announcement-view';
import { CommsHelp } from './communications-help';
import { ClosingMenu } from './closing-menu';
import { SaveTemplateDialog } from './communication-actions';
import { RecipientsModal } from './recipients-modal';
import { ReviewDialog } from './review-dialog';
import {
  CHANNELS,
  COMM_ERRORS,
  COMM_KEY,
  card,
  channelOf,
  outlined,
  plain,
  quiet,
  StatusPill,
  subtle,
} from './communications-shared';

const FIELDS = [
  'Client First Name',
  'Client Full Name',
  'Business Name',
  'Staff Name',
  'Company Phone',
  'Document Upload Link',
];

interface Form {
  name: string;
  senderId: string;
  replyTo: string;
  subject: string;
  previewText: string;
  body: string;
  publishStartsAt: string;
  publishEndsAt: string;
  visibility: string;
}
/**
 * Communications follow-up R08: Show From and Show Until are the firm's wall clock, as the review
 * shows them, whatever zone the browser is in.
 */
const local = (iso: string | null, zone: string) => (iso ? zonedInputDateTime(iso, zone) : '');
const fromLocal = (value: string, zone: string) => (value ? zonedInputToIso(value, zone) : null);
const formOf = (d: CommunicationDetail): Form => ({
  name: d.name,
  senderId: d.sender?.id ?? '',
  replyTo: d.replyTo ?? '',
  subject: d.subject ?? '',
  previewText: d.previewText ?? '',
  body: d.body,
  publishStartsAt: local(d.publishStartsAt, d.timezone),
  publishEndsAt: local(d.publishEndsAt, d.timezone),
  visibility: d.visibility ?? '',
});

/** CM-F09: the field the API refused, in the firm's words (never the API's own text). */
const FIELD_ERRORS: Record<string, string> = {
  publishEndsAt: 'Show Until must be after Show From.',
  publishStartsAt: 'Choose a real date and time.',
  replyTo: 'Enter a valid email address.',
  senderId: 'Choose a verified sender.',
  name: 'Remove the special characters.',
  subject: 'Remove the special characters.',
  previewText: 'Remove the special characters.',
};
const fieldsOf = (e: unknown): Record<string, string> =>
  e instanceof ApiRequestError && e.code === 'VALIDATION_FAILED'
    ? Object.fromEntries(
        (e.details ?? []).map((x) => {
          const field = String(x.path).split('.')[0] ?? '';
          return [field, FIELD_ERRORS[field] ?? 'Check this field.'];
        }),
      )
    : {};

/** CM-F07: when it was last saved, in the firm's time zone. */
const savedAt = (iso: string, timeZone: string) => {
  const parts = {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  } as const;
  try {
    return new Date(iso).toLocaleString('en-US', { ...parts, timeZone });
  } catch {
    return new Date(iso).toLocaleString('en-US', parts);
  }
};

/**
 * Another page's panel around the composer (Create Campaign on Leads, L7): no breadcrumb or page
 * title, Cancel closes the panel, and after Review & Send the panel closes instead of the page
 * moving to the communication.
 */
export interface ComposerEmbed {
  onClose: () => void;
  onDone: (id: string) => void;
}

/** A composer with nothing saved yet (Octavia's Q3): its first save makes the draft. */
const NEW_ID = 'new';

/** The empty communication a new composer shows; nothing of it exists on the server yet. */
function blankDetail(
  channel: CommunicationRow['channel'],
  me: { id: string; name: string },
  timezone: string,
): CommunicationDetail {
  const now = new Date().toISOString();
  return {
    id: NEW_ID,
    channel,
    name: '',
    subject: null,
    status: 'DRAFT',
    opens: 'COMPOSER',
    audienceSummary: null,
    finalCount: null,
    scheduledFor: null,
    sentAt: null,
    createdBy: { userId: me.id, name: me.name },
    deliveredCount: null,
    failedCount: null,
    openRatePercent: null,
    publishStartsAt: null,
    publishEndsAt: null,
    sourceId: null,
    sourceKind: null,
    archived: false,
    updatedAt: now,
    previewText: null,
    body: '',
    sender: null,
    replyTo: null,
    template: null,
    attachments: [],
    mergeFields: { used: [], unknown: [] },
    sms: channel === 'SMS' ? { characters: 0, parts: 0 } : null,
    audience: null,
    timezone,
    visibility: null,
    startedAt: null,
    cancelledAt: null,
    editable: true,
    lockedAt: null,
    savedAt: now,
    // The member's right to send is the API's to check; the first save makes the draft first.
    canSend: true,
    createdAt: now,
    etag: '',
  };
}

/**
 * /communications/new?channel= (Octavia's Q3, Dashboard Review 2): the composer at once, with
 * nothing saved or sent. Save Draft, Choose Recipients, Send Test, a template, an attachment or
 * Review & Send makes the draft first; leaving before then keeps nothing.
 */
export function NewComposer({ channel }: { channel: CommunicationRow['channel'] }) {
  // R08 follow-up: a new one is in the firm's time zone from the start, as a saved one is (the
  // device's only when the firm's cannot be read).
  const availability = useApiQuery(['availability'], () => api.availability.get());
  if (availability.isPending) return <p className="text-sm text-muted">Loading…</p>;
  return (
    <NewComposerForm
      channel={channel}
      timezone={availability.data?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone}
    />
  );
}

function NewComposerForm({
  channel,
  timezone,
}: {
  channel: CommunicationRow['channel'];
  timezone: string;
}) {
  const { me } = useMe();
  const [initial] = useState(() => blankDetail(channel, me.user, timezone));
  return <ComposerForm initial={initial} />;
}

/**
 * /communications/[id]/edit: the channel-aware composer (also inside a panel, `embedded`).
 * `chooseRecipients` (CM-F03, `?recipients=1`) opens Choose Recipients on arrival.
 */
export function Composer({
  id,
  embedded,
  chooseRecipients,
}: {
  id: string;
  embedded?: ComposerEmbed;
  chooseRecipients?: boolean;
}) {
  const detail = useApiQuery([...COMM_KEY, 'detail', id], () => api.communications.get(id));
  if (detail.isError)
    return (
      <div className="flex flex-col gap-3" data-testid="composer-error">
        {embedded ? null : (
          <Link href="/communications" className="text-sm font-medium text-link">
            ← Back to Communications
          </Link>
        )}
        <p role="alert" className={quiet}>
          This communication is not available. It may have been removed, or we could not load it.
        </p>
      </div>
    );
  if (!detail.data) return <p className={quiet}>Loading…</p>;
  return (
    <ComposerForm
      key={detail.data.id}
      initial={detail.data}
      embedded={embedded}
      chooseRecipients={chooseRecipients}
    />
  );
}

function ComposerForm({
  initial,
  embedded,
  chooseRecipients,
}: {
  initial: CommunicationDetail;
  embedded?: ComposerEmbed;
  chooseRecipients?: boolean;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const [d, setD] = useState(initial);
  // Q3: nothing saved yet; the first save makes the draft (NewComposer).
  const isNew = d.id === NEW_ID;
  const [form, setForm] = useState<Form>(() => formOf(initial));
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const [dialog, setDialog] = useState<
    'recipients' | 'test' | 'template' | 'review' | 'strip' | 'saveTemplate' | undefined
  >(() => (chooseRecipients && initial.editable ? 'recipients' : undefined));
  const [mode, setMode] = useState<'NOW' | 'LATER'>(() => (initial.scheduledFor ? 'LATER' : 'NOW'));
  const [when, setWhen] = useState(
    // R08 follow-up: the schedule is the firm's wall clock too, as its Time Zone field says.
    () =>
      local(initial.scheduledFor, initial.timezone) ||
      local(new Date(Date.now() + 86_400_000).toISOString(), initial.timezone),
  );
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  // R3-R05: an announcement previews as the portal shows it, or as the email clients without a
  // portal login get.
  const [annView, setAnnView] = useState<AnnouncementView>('portal');
  const { firm } = useFirm();
  const [pendingChannel, setPendingChannel] = useState<CommunicationRow['channel']>();
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [refused, setRefused] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string>();
  /** CM-F06: where Back, the breadcrumb or Cancel go once the unsaved changes are settled. */
  const [leaving, setLeaving] = useState<() => void>();
  const notice = (text: string, tone: 'success' | 'error') => setMessage({ text, tone });
  const channel = d.channel;
  const meta = channelOf(channel);
  const set = (p: Partial<Form>) => {
    setForm((f) => ({ ...f, ...p }));
    setFieldErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in p))));
    setSaveError(undefined);
  };
  const updateWhen = (value: string) => {
    setWhen(value);
    setFieldErrors((e) => {
      const { when: _when, ...rest } = e;
      return rest;
    });
    setSaveError(undefined);
  };
  const senders = useApiQuery([...COMM_KEY, 'senders'], () => api.communications.senders());
  const locations = useApiQuery([...COMM_KEY, 'locations'], () =>
    api.communications.announcementLocations(),
  );
  const review = useQuery({
    queryKey: [...COMM_KEY, 'review', d.id, d.etag, 'side'],
    queryFn: () => api.communications.review(d.id),
    enabled: !isNew,
  });
  const preview = useQuery({
    queryKey: [...COMM_KEY, 'preview', d.id, d.etag],
    queryFn: () => api.communications.preview(d.id),
    enabled: !isNew,
  });
  const readOnly = !d.editable;
  // CM-F08: images in an email's or an announcement's content (the firm's email images).
  const images = useContentImages('communications');
  const mine = (senders.data ?? []).filter((s) => s.channel === channel);
  // Leads row 14: where the channel's messages go while it holds (Firmivra Mail on a test site).
  const overview = useApiQuery([...COMM_KEY, 'overview'], () => api.communications.overview());
  const holdNote = overview.data?.channels.find((c) => c.channel === channel)?.note ?? null;
  const dirty = JSON.stringify(form) !== JSON.stringify(formOf(d));
  // CM-F09: the API refuses a window that ends before it starts; say so on Show Until at once.
  const windowProblem =
    channel === 'ANNOUNCEMENT' &&
    form.publishStartsAt &&
    form.publishEndsAt &&
    form.publishEndsAt <= form.publishStartsAt
      ? FIELD_ERRORS.publishEndsAt
      : undefined;
  const publishTimeErrors: Record<string, string> = {};
  if (
    channel === 'ANNOUNCEMENT' &&
    form.publishStartsAt &&
    !zonedInputToIso(form.publishStartsAt, d.timezone)
  )
    publishTimeErrors.publishStartsAt = FIELD_ERRORS.publishStartsAt!;
  if (
    channel === 'ANNOUNCEMENT' &&
    form.publishEndsAt &&
    !zonedInputToIso(form.publishEndsAt, d.timezone)
  )
    publishTimeErrors.publishEndsAt = FIELD_ERRORS.publishStartsAt!;
  const scheduleProblem =
    mode === 'LATER' && channel !== 'ANNOUNCEMENT' && !fromLocal(when, d.timezone)
      ? FIELD_ERRORS.publishStartsAt
      : undefined;

  // CM-F06: the shared Back bar (SH1, a composer opened with ?from=) asks first too, and closing or
  // reloading the tab asks in the browser's own words.
  useUnsavedChanges(dirty && !readOnly);
  useEffect(() => {
    if (!dirty || readOnly) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, readOnly]);
  /** Back, the breadcrumb and Cancel go at once when nothing is unsaved; otherwise they ask. */
  const guard = (go: () => void) => (event: MouseEvent) => {
    if (!dirty || readOnly) return;
    event.preventDefault();
    setLeaving(() => go);
  };
  const toList = () => router.push('/communications');

  /** Takes a fresh detail here and in the page's cache, so coming back shows what was saved. */
  const keep = (next: CommunicationDetail) => {
    setD(next);
    setForm(formOf(next));
    qc.setQueryData([...COMM_KEY, 'detail', next.id], next);
  };
  const refresh = async () => {
    const next = await api.communications.get(d.id);
    keep(next);
    await qc.invalidateQueries({ queryKey: [...COMM_KEY, 'list'] });
    return next;
  };
  /**
   * Sends only what changed, with the etag. Answers the fresh detail, or undefined after reporting
   * the problem. A new composer's first save makes the draft (Q3), and the page's address then
   * names it, so a reload opens it.
   */
  const save = async (quiet = false): Promise<CommunicationDetail | undefined> => {
    if (Object.keys(publishTimeErrors).length > 0) {
      setFieldErrors(publishTimeErrors);
      const text = Object.values(publishTimeErrors)[0]!;
      setSaveError(text);
      notice(text, 'error');
      return undefined;
    }
    if (!dirty && !isNew) return d;
    if (windowProblem) {
      setFieldErrors({ publishEndsAt: windowProblem });
      setSaveError(windowProblem);
      notice(windowProblem, 'error');
      return undefined;
    }
    let current = d;
    if (isNew) {
      setSaving(true);
      try {
        current = await api.communications.create({ channel });
        // From here on this is that draft, even if the changes below are refused: a second save
        // never makes a second draft.
        setD(current);
      } catch (e) {
        const text = errorMessage(e, COMM_ERRORS);
        setSaveError(text);
        notice(text, 'error');
        setSaving(false);
        return undefined;
      }
      const from = safeOrigin(new URLSearchParams(window.location.search).get(ORIGIN_PARAM));
      const edit = `/communications/${current.id}/edit`;
      window.history.replaceState(null, '', from ? withOrigin(edit, from) : edit);
      if (JSON.stringify(form) === JSON.stringify(formOf(current))) {
        keep(current);
        setSaving(false);
        void qc.invalidateQueries({ queryKey: [...COMM_KEY, 'list'] });
        if (!quiet) notice('Draft saved.', 'success');
        return current;
      }
    }
    const base = formOf(current);
    const patch: Record<string, unknown> = {};
    if (form.name !== base.name) patch.name = form.name.trim() || 'Untitled communication';
    // R01: a new draft keeps the sender the API gave it; From has no "none" to choose.
    if (form.senderId && form.senderId !== base.senderId) patch.senderId = form.senderId;
    if (form.replyTo !== base.replyTo) patch.replyTo = form.replyTo.trim() || null;
    if (form.subject !== base.subject) patch.subject = form.subject.trim() || null;
    if (form.previewText !== base.previewText) patch.previewText = form.previewText.trim() || null;
    if (form.body !== base.body) patch.body = form.body;
    if (form.publishStartsAt !== base.publishStartsAt)
      patch.publishStartsAt = fromLocal(form.publishStartsAt, current.timezone);
    if (form.publishEndsAt !== base.publishEndsAt)
      patch.publishEndsAt = fromLocal(form.publishEndsAt, current.timezone);
    if (form.visibility !== base.visibility) patch.visibility = form.visibility || null;
    setSaving(true);
    try {
      const next = await api.communications.update(current.id, { ...patch, etag: current.etag });
      keep(next);
      setFieldErrors({});
      setSaveError(undefined);
      void qc.invalidateQueries({ queryKey: [...COMM_KEY, 'list'] });
      if (!quiet) notice('Draft saved.', 'success');
      return next;
    } catch (e) {
      const fields = fieldsOf(e);
      const text = Object.values(fields)[0] ?? errorMessage(e, COMM_ERRORS);
      setFieldErrors(fields);
      setSaveError(text);
      notice(text, 'error');
      return undefined;
    } finally {
      setSaving(false);
    }
  };
  const switchTo = async (to: CommunicationRow['channel'], confirm = false) => {
    if (to === channel) return;
    const saved = await save(true);
    if (!saved) return;
    try {
      const next = await api.communications.update(saved.id, {
        channel: to,
        ...(confirm ? { confirmStripContent: true } : {}),
        etag: saved.etag,
      });
      keep(next);
      setDialog(undefined);
    } catch (e) {
      if (
        e instanceof Error &&
        'code' in e &&
        (e as { code: string }).code === 'CONTENT_WOULD_BE_LOST'
      ) {
        setPendingChannel(to);
        setDialog('strip');
      } else notice(errorMessage(e, COMM_ERRORS), 'error');
    }
  };

  const checks = review.data?.checks ?? [];
  const saveDraft = (
    <button
      type="button"
      disabled={readOnly || saving || !dirty}
      className={outlined}
      onClick={() => void save()}
    >
      Save Draft
    </button>
  );
  // CM-Y07: a disabled Send Test says why.
  const testOff = readOnly
    ? 'This communication was already sent or canceled, so there is nothing to test.'
    : channel === 'ANNOUNCEMENT'
      ? 'An announcement posts to the client portal, and clients without a portal login get it by email. It has no test: Preview shows how each will look.'
      : null;
  const sendTest = (
    <button
      type="button"
      disabled={testOff !== null}
      // The reason is the button's description: on hover, and read with it.
      title={testOff ?? undefined}
      className={subtle}
      onClick={() => void save(true).then((s) => s && setDialog('test'))}
    >
      Send Test
    </button>
  );
  const reviewBtn = (
    <button
      type="button"
      disabled={readOnly || saving || !d.canSend}
      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control bg-action px-5 text-sm font-semibold text-on-action hover:opacity-90 disabled:opacity-50"
      onClick={() => {
        if (scheduleProblem) {
          setFieldErrors((errors) => ({ ...errors, when: scheduleProblem }));
          setSaveError(scheduleProblem);
          notice(scheduleProblem, 'error');
          return;
        }
        void save(true).then((s) => {
          if (s) setDialog('review');
        });
      }}
    >
      Review &amp; {mode === 'LATER' && channel !== 'ANNOUNCEMENT' ? 'Schedule' : 'Send'}
    </button>
  );
  const typeLabel = { EMAIL: 'Email', SMS: 'Text Message (SMS)', ANNOUNCEMENT: 'Announcement' };
  const chips = d.audience?.chips.filter((c) => !c.kind.startsWith('EXCLUDE')) ?? [];
  // C20: Add all eligible can name thousands one by one; the field shows the first few.
  const CHIPS_SHOWN = 10;
  // CM-F07: only a confirmed save moves the time; a refused one says why.
  const saveState = saving
    ? 'Saving…'
    : saveError
      ? `Not saved: ${saveError}`
      : dirty
        ? 'Unsaved changes'
        : isNew
          ? 'Not saved yet'
          : `Last saved ${savedAt(d.savedAt, d.timezone)}`;
  const recipients = (
    <div className="flex flex-col gap-1" data-testid="recipients-field">
      <span className="flex items-center gap-2 text-sm font-medium text-heading">
        Recipients <CommsHelp area="recipients" />
      </span>
      <div className="flex flex-wrap items-center gap-2 rounded-control border border-border p-2">
        {chips.length === 0 ? (
          <span className="px-1 text-sm text-muted">No recipients chosen yet</span>
        ) : null}
        {chips.slice(0, CHIPS_SHOWN).map((c) => (
          <span
            key={`${c.kind}${c.id}`}
            className="inline-flex items-center rounded-pill bg-info-soft px-3 py-1 text-xs font-medium text-info"
          >
            {c.label}
            {c.count !== null && c.kind === 'SEGMENT' ? ` (${c.count})` : ''}
          </span>
        ))}
        {chips.length > CHIPS_SHOWN ? (
          <span className="px-1 text-xs font-medium text-muted" data-testid="more-recipients">
            and {chips.length - CHIPS_SHOWN} more
          </span>
        ) : null}
        <button
          type="button"
          disabled={readOnly}
          onClick={() => void save(true).then((s) => s && setDialog('recipients'))}
          className={`${outlined} ml-auto min-h-9`}
        >
          <UsersThree aria-hidden weight="bold" className="size-4" /> Choose Recipients
        </button>
      </div>
      {channel === 'ANNOUNCEMENT' ? (
        <p className="text-xs text-muted">
          Only the clients you choose who have an active portal login see it, where you set above.
        </p>
      ) : null}
      {d.audience ? (
        <p className="text-xs text-muted" data-testid="audience-count">
          {d.audience.finalCount} can receive this{' '}
          {channel === 'ANNOUNCEMENT' ? 'announcement' : 'message'}
          {d.audience.selectedCount - d.audience.finalCount > 0
            ? ` · ${d.audience.selectedCount - d.audience.finalCount} left out`
            : ''}
        </p>
      ) : null}
    </div>
  );

  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="composer">
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <StatusPill status={d.status} />
          <div className="flex flex-wrap gap-2" role="group" aria-label="Top actions">
            {saveDraft}
            {sendTest}
            {reviewBtn}
          </div>
        </div>
      ) : (
        <>
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm">
            <Link
              href="/communications"
              aria-label="Back to Communications"
              className="text-link"
              onClick={guard(toList)}
            >
              <ArrowLeft aria-hidden weight="bold" className="size-4" />
            </Link>
            <Link href="/communications" className="text-link" onClick={guard(toList)}>
              Communications
            </Link>
            <span aria-hidden className="text-muted">
              ›
            </span>
            <span className="font-semibold text-heading">
              {d.status === 'DRAFT' ? 'New Communication' : 'Edit Communication'}
            </span>
          </nav>
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="flex items-center gap-2 font-display text-3xl font-bold text-heading">
                  Create New Communication <CommsHelp area="composer" />
                </h1>
                <StatusPill status={d.status} />
              </div>
              <p className="text-base text-muted">
                Build, preview, and send a message to the right audience.
              </p>
              <p aria-hidden className="mt-1 text-xs text-muted">
                {saveState}
              </p>
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Top actions">
              {saveDraft}
              {sendTest}
              {reviewBtn}
            </div>
          </header>
        </>
      )}
      {message ? (
        <Toast message={message.text} tone={message.tone} onDismiss={() => setMessage(undefined)} />
      ) : null}
      {readOnly ? (
        <p
          role="status"
          className="rounded-lg bg-warning-soft p-3 text-sm text-warning"
          data-testid="read-only"
        >
          This communication can no longer be edited.{' '}
          <Link href={`/communications/${d.id}`} className="font-medium underline">
            View it
          </Link>
        </p>
      ) : null}

      <section className={card} aria-label="Communication type">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-heading">
          Communication Type <CommsHelp area="channel" />
        </h2>
        <div
          role="tablist"
          aria-label="Communication type"
          className="grid grid-cols-3 overflow-hidden rounded-control border border-border"
        >
          {CHANNELS.map((c) => (
            <button
              key={c.channel}
              type="button"
              role="tab"
              aria-selected={channel === c.channel}
              disabled={readOnly || saving}
              onClick={() => void switchTo(c.channel)}
              className={`inline-flex min-h-11 items-center justify-center gap-2 px-2 text-sm ${channel === c.channel ? 'bg-action font-semibold text-on-action' : 'font-medium text-heading hover:bg-canvas'}`}
            >
              <c.icon aria-hidden weight="fill" className="size-4 shrink-0" />
              <span className="truncate">{typeLabel[c.channel]}</span>
            </button>
          ))}
        </div>
      </section>

      <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <section
          className={`${card} flex flex-col gap-4`}
          aria-label="Message"
          data-testid="composer-form"
        >
          <Input
            label={channel === 'ANNOUNCEMENT' ? 'Announcement Name' : 'Campaign Name'}
            value={form.name}
            disabled={readOnly}
            onChange={(e) => set({ name: e.target.value })}
          />

          {channel !== 'ANNOUNCEMENT' ? recipients : null}

          {channel !== 'ANNOUNCEMENT' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Select
                label={channel === 'SMS' ? 'From Number' : 'From'}
                value={form.senderId}
                disabled={readOnly}
                onChange={(e) => set({ senderId: e.target.value })}
                options={
                  mine.length
                    ? [
                        // R01: a saved draft with no sender says so instead of showing the first
                        // one (a new one gets the firm's sender when it is first saved).
                        ...(form.senderId || isNew
                          ? []
                          : [{ value: '', label: 'Choose a sender' }]),
                        ...mine.map((s) => ({ value: s.id, label: s.label })),
                      ]
                    : [{ value: '', label: 'No sender connected' }]
                }
              />
              {channel === 'EMAIL' ? (
                <Input
                  label="Reply-To"
                  type="email"
                  value={form.replyTo}
                  disabled={readOnly}
                  onChange={(e) => set({ replyTo: e.target.value })}
                />
              ) : null}
            </div>
          ) : null}
          {holdNote ? (
            <p
              role="note"
              data-testid="hold-note"
              className="rounded-lg bg-info-soft p-3 text-sm text-text"
            >
              {holdNote}
            </p>
          ) : null}

          {channel !== 'SMS' ? (
            <Input
              label={channel === 'ANNOUNCEMENT' ? 'Title' : 'Subject Line'}
              value={form.subject}
              disabled={readOnly}
              onChange={(e) => set({ subject: e.target.value })}
            />
          ) : null}
          {channel === 'EMAIL' ? (
            <Input
              label="Preview Text (optional)"
              value={form.previewText}
              disabled={readOnly}
              onChange={(e) => set({ previewText: e.target.value })}
            />
          ) : null}

          {channel === 'SMS' ? (
            <div>
              <Textarea
                label="Message"
                rows={5}
                value={form.body}
                disabled={readOnly}
                onChange={(e) => set({ body: e.target.value })}
              />
              {/* Templates Review Two R02: parts as carriers count them, shared with the API. */}
              <p className="mt-1 text-xs text-muted" data-testid="sms-count">
                {smsCountText(form.body)}. Plain text only.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {images.fileInput}
              <RichTextEditor
                label="Message"
                required
                value={form.body}
                onChange={(html) => set({ body: html })}
                maxLength={50_000}
                disabled={readOnly}
                // CM-F10: the five mail-safe fonts; CM-F08: an image, sized and placed.
                fonts={CONTENT_FONTS}
                imageSizing={IMAGE_SIZING}
                onInsertImage={images.insert}
              />
              {images.busy ? <p className="text-xs text-muted">Uploading the image…</p> : null}
              {images.problem ? (
                <p role="alert" className="text-xs text-danger">
                  {images.problem}
                </p>
              ) : null}
            </div>
          )}
          {/* CM-F11: a reusable closing, the firm's or the member's own, added at the end. */}
          <ClosingMenu
            channel={channel}
            disabled={readOnly}
            onInsert={(closing) =>
              set({
                body:
                  channel === 'SMS'
                    ? `${form.body.trimEnd()}${form.body.trim() ? '\n\n' : ''}${closing}`
                    : `${form.body}${closing}`,
              })
            }
            onNotice={notice}
          />

          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Select
                label="Personalize"
                value=""
                disabled={readOnly}
                onChange={(e) => {
                  const f = e.target.value;
                  if (!f) return;
                  set({
                    body:
                      channel === 'SMS'
                        ? `${form.body}[${f}]`
                        : /<\/p>\s*$/.test(form.body)
                          ? form.body.replace(/<\/p>\s*$/, `[${f}]</p>`)
                          : `${form.body}<p>[${f}]</p>`,
                  });
                }}
                options={[
                  { value: '', label: 'Insert Personalization Field' },
                  ...FIELDS.filter((f) => channel !== 'ANNOUNCEMENT' || f !== 'Staff Name').map(
                    (f) => ({ value: f, label: `[${f}]` }),
                  ),
                ]}
              />
            </div>
            <span className="flex h-10 items-center">
              <CommsHelp area="message" />
            </span>
          </div>
          {d.mergeFields.unknown.length > 0 ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-lg bg-warning-soft p-3 text-sm text-warning"
              data-testid="unknown-fields"
            >
              <Warning aria-hidden weight="fill" className="mt-0.5 size-4 shrink-0" />
              Unknown merge fields: {d.mergeFields.unknown.map((u) => `[${u}]`).join(', ')}.
            </p>
          ) : null}

          {channel === 'ANNOUNCEMENT' ? (
            <div
              className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto]"
              data-testid="announcement-window"
            >
              <Input
                label="Show From"
                type="datetime-local"
                value={form.publishStartsAt}
                disabled={readOnly}
                error={fieldErrors.publishStartsAt ?? publishTimeErrors.publishStartsAt}
                onChange={(e) => set({ publishStartsAt: e.target.value })}
              />
              <Input
                label="Show Until"
                type="datetime-local"
                value={form.publishEndsAt}
                disabled={readOnly}
                error={
                  fieldErrors.publishEndsAt ?? publishTimeErrors.publishEndsAt ?? windowProblem
                }
                onChange={(e) => set({ publishEndsAt: e.target.value })}
              />
              <p
                className="text-xs text-muted sm:col-span-4 sm:row-start-2"
                data-testid="announcement-zone"
              >
                Show From and Show Until are in the firm&apos;s time zone,{' '}
                {d.timezone.replace(/_/g, ' ')}.
              </p>
              <Select
                label="Where"
                value={form.visibility}
                disabled={readOnly}
                onChange={(e) => set({ visibility: e.target.value })}
                options={[
                  { value: '', label: 'Choose…' },
                  ...(locations.data ?? []).map((l) => ({ value: l.key, label: l.label })),
                ]}
              />
              <span className="flex h-10 items-center self-end">
                <CommsHelp area="window" />
              </span>
            </div>
          ) : null}
          {channel === 'ANNOUNCEMENT' ? recipients : null}

          {/* Files go with an email; one added to an announcement before can still be removed. */}
          {channel === 'EMAIL' || (channel === 'ANNOUNCEMENT' && d.attachments.length > 0) ? (
            <div data-testid="attachments">
              <h2 className="mb-2 flex items-center gap-2 text-sm font-medium text-heading">
                <span>
                  Attachments <span className="font-normal text-muted">(Optional)</span>
                </span>
                <CommsHelp area="attachments" />
              </h2>
              {channel === 'EMAIL' ? (
                <FileDropzone
                  label="Attachments"
                  multiple
                  accept={[...TEMPLATE_ATTACHMENT_ACCEPT]}
                  maxBytes={TEMPLATE_ATTACHMENT_MAX_BYTES}
                  hints={['PDF, DOCX, XLSX, JPG, PNG (Max 10MB per file, 20MB together)']}
                  disabled={uploading || readOnly}
                  onReject={(rejections) =>
                    setRefused(
                      refusedFiles(rejections, {
                        types: 'PDF, DOCX, XLSX, JPG or PNG',
                        maxBytes: TEMPLATE_ATTACHMENT_MAX_BYTES,
                      }),
                    )
                  }
                  onFiles={async (files) => {
                    setRefused('');
                    // A new composer's draft first (Q3); what is typed is kept, not refreshed away.
                    const saved = await save(true);
                    if (!saved) return;
                    setUploading(true);
                    try {
                      for (const file of files) {
                        await uploadFile(file, {
                          start: (facts) => api.communications.startAttachment(saved.id, facts),
                          finish: (uploadToken) =>
                            api.communications.confirmAttachment({ uploadToken }),
                          maxBytes: TEMPLATE_ATTACHMENT_MAX_BYTES,
                        });
                      }
                      await refresh();
                      notice('Attachment added.', 'success');
                    } catch (e) {
                      notice(errorMessage(e, COMM_ERRORS), 'error');
                    } finally {
                      setUploading(false);
                    }
                  }}
                />
              ) : (
                <p className="text-sm text-danger">
                  Files are not sent with an announcement yet. Remove them to publish, or send an
                  email.
                </p>
              )}
              {channel === 'EMAIL' && refused ? (
                <p role="alert" className="mt-2 text-sm wrap-anywhere text-danger">
                  {refused}
                </p>
              ) : null}
              {d.attachments.length > 0 ? (
                <ul className="mt-2">
                  {d.attachments.map((a) => (
                    <li
                      key={a.id}
                      className="flex items-center justify-between gap-2 border-t border-divider py-1.5 text-sm first:border-t-0"
                    >
                      <span className="min-w-0 truncate text-heading">{a.fileName}</span>
                      {/* The scan gap: nothing goes out until every file is checked clean. */}
                      {a.scanStatus === 'INFECTED' || a.scanStatus === 'FAILED' ? (
                        <span className="shrink-0 text-xs font-semibold text-danger">
                          Blocked by the virus check: remove it
                        </span>
                      ) : a.scanStatus && a.scanStatus !== 'CLEAN' ? (
                        <span className="shrink-0 text-xs text-muted">Checking for viruses…</span>
                      ) : null}
                      <button
                        type="button"
                        aria-label={`Remove ${a.fileName}`}
                        disabled={readOnly}
                        onClick={async () => {
                          try {
                            await api.communications.removeAttachment(d.id, a.id);
                            await refresh();
                          } catch (e) {
                            notice(errorMessage(e, COMM_ERRORS), 'error');
                          }
                        }}
                        className="flex size-8 items-center justify-center rounded-control text-danger hover:bg-danger-soft"
                      >
                        <Trash aria-hidden weight="bold" className="size-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          {channel === 'EMAIL' ? (
            <p className="flex items-center gap-2 rounded-lg bg-info-soft p-3 text-sm text-info">
              <Info aria-hidden weight="fill" className="size-5 shrink-0" />
              An unsubscribe link and company mailing information will be added automatically.
            </p>
          ) : null}
        </section>

        <aside className="flex min-w-0 flex-col gap-4" aria-label="Delivery and preview">
          {channel !== 'ANNOUNCEMENT' ? (
            <section className={card} aria-label="Delivery" data-testid="delivery">
              <h2 className="mb-1 flex items-center gap-2 font-display text-lg font-bold text-heading">
                Delivery <CommsHelp area="delivery" />
              </h2>
              <Radio
                name="when"
                label="Send Now"
                checked={mode === 'NOW'}
                disabled={readOnly}
                onChange={() => setMode('NOW')}
              />
              <p className="-mt-2 mb-1 pl-7 text-xs text-muted">
                Send this message immediately after you review.
              </p>
              <Radio
                name="when"
                label="Schedule for Later"
                checked={mode === 'LATER'}
                disabled={readOnly}
                onChange={() => setMode('LATER')}
              />
              <p className="-mt-2 mb-1 pl-7 text-xs text-muted">
                Choose a date and time to send this message.
              </p>
              {mode === 'LATER' ? (
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <Input
                    label="Date"
                    type="date"
                    value={when.slice(0, 10)}
                    disabled={readOnly}
                    error={fieldErrors.when}
                    onChange={(e) =>
                      updateWhen(`${e.target.value}T${when.slice(11, 16) || '09:00'}`)
                    }
                  />
                  <Input
                    label="Time"
                    type="time"
                    value={when.slice(11, 16)}
                    disabled={readOnly}
                    error={fieldErrors.when}
                    onChange={(e) => updateWhen(`${when.slice(0, 10)}T${e.target.value}`)}
                  />
                </div>
              ) : null}
              <div className="mt-2">
                <Select
                  label="Time Zone"
                  value={d.timezone}
                  disabled
                  onChange={() => undefined}
                  options={[{ value: d.timezone, label: d.timezone.replace('_', ' ') }]}
                />
              </div>
            </section>
          ) : null}
          <section className={card} aria-label="Template" data-testid="template-card">
            <h2 className="mb-2 flex items-center gap-2 font-display text-lg font-bold text-heading">
              Template <CommsHelp area="template" />
            </h2>
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2 text-sm text-heading">
                <FileText aria-hidden weight="fill" className="size-5 shrink-0 text-action" />
                <span className="truncate">{d.template ? d.template.name : 'No template'}</span>
              </span>
              <button
                type="button"
                disabled={readOnly}
                className={`${subtle} min-h-9`}
                onClick={() =>
                  isNew
                    ? void save(true).then((s) => s && setDialog('template'))
                    : setDialog('template')
                }
              >
                {d.template ? 'Change Template' : 'Use a Template'}
              </button>
            </div>
            <button
              type="button"
              disabled={readOnly}
              className={`${subtle} mt-2 min-h-9`}
              onClick={() =>
                isNew
                  ? void save(true).then((s) => s && setDialog('saveTemplate'))
                  : setDialog('saveTemplate')
              }
            >
              Save as Template
            </button>
          </section>
          <section className={card} aria-label="Message preview" data-testid="message-preview">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 font-display text-lg font-bold text-heading">
                Message Preview <CommsHelp area="preview" />
              </h2>
              {channel === 'ANNOUNCEMENT' ? (
                <AnnouncementViewSwitch view={annView} onChange={setAnnView} />
              ) : null}
              <div
                className="flex overflow-hidden rounded-control border border-border"
                role="group"
                aria-label="Preview size"
              >
                {(['desktop', 'mobile'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={device === k}
                    onClick={() => setDevice(k)}
                    className={`min-h-9 px-3 text-xs font-medium ${device === k ? 'bg-action text-on-action' : 'text-heading hover:bg-canvas'}`}
                  >
                    {k === 'desktop' ? 'Desktop' : 'Mobile'}
                  </button>
                ))}
              </div>
            </div>
            {preview.data ? (
              <div
                className={`mx-auto rounded-lg border border-divider bg-canvas p-3 text-sm ${device === 'mobile' ? 'max-w-56' : ''}`}
              >
                {preview.data.subject ? (
                  <p className="mb-1 font-semibold text-heading">{preview.data.subject}</p>
                ) : null}
                {channel === 'SMS' || !preview.data.body ? (
                  <p className="max-h-40 overflow-hidden whitespace-pre-wrap text-text">
                    {plain(preview.data.body) || 'Your message appears here.'}
                  </p>
                ) : (
                  // As the email or announcement will look (CM-F08, CM-F10).
                  <HtmlFrame
                    html={
                      channel === 'ANNOUNCEMENT'
                        ? announcementHtml(annView, preview.data.body, firm.name)
                        : preview.data.body
                    }
                    title="Message preview"
                    className="h-48 bg-surface"
                    testId="composer-preview"
                  />
                )}
              </div>
            ) : (
              <p className={quiet}>
                {preview.isError ? 'The preview is not available right now.' : 'Loading…'}
              </p>
            )}
            {preview.data?.sms ? (
              <p className="mt-1 text-xs text-muted">
                {preview.data.sms.characters} characters, {preview.data.sms.parts} part(s).
              </p>
            ) : null}
          </section>
          <section className={card} aria-label="Pre-send checklist" data-testid="checklist">
            <h2 className="mb-2 flex items-center gap-2 font-display text-lg font-bold text-heading">
              Pre-Send Checklist <CommsHelp area="checklist" />
            </h2>
            {checks.length === 0 ? (
              <p className={quiet}>
                {review.isError ? 'The checklist is not available right now.' : 'Checking…'}
              </p>
            ) : (
              <ul className="grid gap-1 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
                {checks.map((c, i) => {
                  const Glyph =
                    c.severity === 'OK' ? CheckCircle : c.severity === 'WARN' ? Warning : XCircle;
                  return (
                    <li
                      key={i}
                      className={`flex items-start gap-2 text-sm ${c.severity === 'OK' ? 'text-success' : c.severity === 'WARN' ? 'text-warning' : 'text-danger'}`}
                    >
                      <Glyph aria-hidden weight="fill" className="mt-0.5 size-4 shrink-0" />
                      <span>{c.message}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </aside>
      </div>

      <footer className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface p-3 shadow-md">
        {embedded ? (
          <button
            type="button"
            className={subtle}
            // While a save is under way it waits: its outcome decides whether anything is unsaved
            // (a Cancel right after Save Draft asked about changes already being saved).
            disabled={saving}
            onClick={(event) =>
              dirty && !readOnly ? guard(embedded.onClose)(event) : embedded.onClose()
            }
          >
            Cancel
          </button>
        ) : (
          <Link href="/communications" className={subtle} onClick={guard(toList)}>
            Cancel
          </Link>
        )}
        <p className="text-xs text-muted" role="status" data-testid="save-state">
          {saveState}
        </p>
        <div className="flex flex-wrap gap-2">
          {saveDraft}
          {sendTest}
          {reviewBtn}
        </div>
      </footer>

      {dialog === 'recipients' ? (
        <RecipientsModal
          detail={d}
          onClose={() => {
            setDialog(undefined);
            if (chooseRecipients) router.replace(`/communications/${d.id}/edit`);
          }}
          onApplied={() => {
            setDialog(undefined);
            if (chooseRecipients) router.replace(`/communications/${d.id}/edit`);
            void refresh();
          }}
        />
      ) : null}
      {dialog === 'review' ? (
        <ReviewDialog
          detail={d}
          scheduledFor={
            mode === 'LATER' && channel !== 'ANNOUNCEMENT' ? fromLocal(when, d.timezone) : null
          }
          onClose={() => setDialog(undefined)}
          onDone={(cid) => {
            void qc.invalidateQueries({ queryKey: [...COMM_KEY] });
            if (embedded) embedded.onDone(cid);
            else router.push(`/communications/${cid}`);
          }}
        />
      ) : null}
      {dialog === 'saveTemplate' ? (
        <SaveTemplateDialog
          id={d.id}
          name={d.name}
          onClose={() => setDialog(undefined)}
          onNotice={notice}
        />
      ) : null}
      {dialog === 'test' ? (
        <TestDialog detail={d} onClose={() => setDialog(undefined)} onNotice={notice} />
      ) : null}
      {dialog === 'template' ? (
        <TemplateDialog
          detail={d}
          onClose={() => setDialog(undefined)}
          onUsed={(next) => {
            keep(next);
            setDialog(undefined);
            notice('Template copied into this draft.', 'success');
          }}
          onNotice={notice}
        />
      ) : null}
      {dialog === 'strip' ? (
        <Modal
          open
          title="Switch the type?"
          subtitle="Text messages have no formatting, images or attachments. They will be removed."
          onClose={() => setDialog(undefined)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDialog(undefined)}>
                Keep {meta.label}
              </Button>
              <Button onClick={() => pendingChannel && void switchTo(pendingChannel, true)}>
                Switch and remove
              </Button>
            </>
          }
        >
          <p className="text-sm text-text">Your wording stays. Only the formatting is removed.</p>
        </Modal>
      ) : null}
      {leaving ? (
        <Modal
          open
          title="Save your changes?"
          subtitle="This draft has changes you have not saved."
          onClose={() => setLeaving(undefined)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setLeaving(undefined)}>
                Keep Editing
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setLeaving(undefined);
                  setForm(formOf(d));
                  leaving();
                }}
              >
                Discard
              </Button>
              <Button
                disabled={saving}
                onClick={async () => {
                  if (await save(true)) {
                    setLeaving(undefined);
                    leaving();
                  }
                }}
              >
                Save Draft
              </Button>
            </>
          }
        >
          <p className="text-sm text-text">
            Save Draft keeps them and leaves. Discard leaves without them; what you saved before
            stays as it was.
          </p>
          {saveError ? (
            <p role="alert" className="mt-2 text-sm font-medium text-danger">
              {saveError}
            </p>
          ) : null}
        </Modal>
      ) : null}
    </div>
  );
}

/**
 * Communications Review 3 R01: why a test did not go, with the next step: another address than
 * your own, no connected sender, or what the provider said.
 */
function testSendProblem(e: unknown, sms: boolean): string {
  if (!(e instanceof ApiRequestError)) return errorMessage(e, COMM_ERRORS);
  if (e.code === 'TEST_SEND_REFUSED')
    return sms
      ? // Follow-up of the lead's Dec 16 review: "add your number first" is said once.
        /profile/i.test(e.message)
        ? `${e.message}.`
        : `${e.message}. Use the mobile number on your profile.`
      : `${e.message}. Use your own sign-in address; to see it as a client would, use Preview.`;
  // R01: the API says which next step (no sender chosen, sender not connected, provider refused).
  if (e.code === 'PROVIDER_ERROR' || e.code === 'CHANNEL_UNAVAILABLE') return e.message;
  return errorMessage(e, COMM_ERRORS);
}

function TestDialog({
  detail,
  onClose,
  onNotice,
}: {
  detail: CommunicationDetail;
  onClose: () => void;
  onNotice: (t: string, tone: 'success' | 'error') => void;
}) {
  const { me } = useMe();
  const sms = detail.channel === 'SMS';
  // Communications Review 3 R01: a test goes only to your own address or number, so it starts
  // filled in with it.
  const own = sms ? '' : me.user.email;
  const [value, setValue] = useState(own);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  return (
    <Modal
      open
      title="Send Test"
      subtitle="A test never counts as a recipient and does not change the draft."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || !value.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                await api.communications.testSend(
                  detail.id,
                  sms ? { toPhone: value.trim() } : { toEmail: value.trim() },
                );
                onNotice(`Test sent to ${value.trim()}.`, 'success');
                onClose();
              } catch (e) {
                setProblem(testSendProblem(e, sms));
                setBusy(false);
              }
            }}
          >
            Send Test
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2" data-testid="test-dialog">
        <Input
          label={sms ? 'Send a test to (+15551234567)' : 'Send a test to'}
          type={sms ? 'text' : 'email'}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setProblem(undefined);
          }}
        />
        <p className="text-sm text-muted">
          {sms
            ? 'A test goes only to the mobile number on your own profile.'
            : 'A test goes only to your own sign-in address, so a client never gets one.'}
        </p>
        {problem ? (
          <p role="alert" className="text-sm text-danger" data-testid="test-problem">
            {problem}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

function TemplateDialog({
  detail,
  onClose,
  onUsed,
  onNotice,
}: {
  detail: CommunicationDetail;
  onClose: () => void;
  onUsed: (d: CommunicationDetail) => void;
  onNotice: (t: string, tone: 'success' | 'error') => void;
}) {
  const kinds: MessageTemplateKind[] =
    detail.channel === 'SMS'
      ? ['SMS']
      : detail.channel === 'ANNOUNCEMENT'
        ? ['ANNOUNCEMENT']
        : ['EMAIL', 'CAMPAIGN'];
  // Templates Review Two P03: the server filters each kind (active only), not the first 50 of
  // every kind filtered here, so no template of the channel is left out.
  const list = useApiQuery([...COMM_KEY, 'composer-templates', detail.channel], async () =>
    (
      await Promise.all(
        kinds.map((kind) =>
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
      )
    ).flatMap((page) => page.items),
  );
  const items = list.data ?? [];
  return (
    <Modal
      open
      title="Use a Template"
      subtitle="The template's wording replaces the message. The template itself is not changed."
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
      }
    >
      <ul className="max-h-80 overflow-auto" data-testid="template-list">
        {items.length === 0 ? (
          <li className={quiet}>
            {list.isError
              ? 'Templates are not available right now.'
              : 'No active templates for this type.'}
          </li>
        ) : null}
        {items.map((t) => (
          <li
            key={t.id}
            className="flex items-center justify-between gap-2 border-t border-divider py-2 first:border-t-0"
          >
            <span className="min-w-0 truncate text-sm font-medium text-heading">{t.name}</span>
            <button
              type="button"
              className="text-sm font-medium text-link"
              onClick={async () => {
                try {
                  onUsed(
                    await api.communications.useTemplate(detail.id, {
                      templateId: t.id,
                      etag: detail.etag,
                    }),
                  );
                } catch (e) {
                  onNotice(errorMessage(e, COMM_ERRORS), 'error');
                  onClose();
                }
              }}
            >
              Use
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
