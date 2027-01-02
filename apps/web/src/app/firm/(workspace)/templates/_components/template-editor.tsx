'use client';

import {
  ApiRequestError,
  DOCUMENT_ERRORS,
  type MessageTemplateDetail,
  type MessageTemplateKind,
  type MergeField,
  TEMPLATE_ATTACHMENT_MAX_BYTES,
  TEMPLATE_ATTACHMENT_ACCEPT,
  smsCountText,
} from '@firmivra/types';
import {
  Button,
  Checkbox,
  FileDropzone,
  Input,
  Modal,
  RichTextEditor,
  Select,
  Textarea,
  Toast,
} from '@firmivra/ui';
import {
  ArrowLeft,
  Copy,
  DownloadSimple,
  Eye,
  FloppyDisk,
  PaperPlaneTilt,
  Trash,
  X,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type MouseEvent, useEffect, useRef, useState } from 'react';
import { useFirm } from '../../../../../components/firm-context';
import { OriginLink } from '../../../../../components/origin-link';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { markReturn, ORIGIN_PARAM, safeOrigin, withOrigin } from '../../../../../lib/origin';
import { useMyGrants } from '../../../../../lib/my-grants';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { useUnsavedChanges } from '../../../../../lib/unsaved';
import { uploadFile } from '../../../../../lib/upload';
import { withTyped } from './tag-input';
import {
  type StructureDraft,
  StructurePanel,
  draftOf,
  hasStructure,
  linkTarget,
  structurePayload,
} from './structure-panel';
import { ArchiveDialog } from './template-actions';
import { useTemplateGrants } from './template-grants';
import { IMAGE_SIZING, useButtonDialog, useContentImages } from './content-tools';
import { PreviewDialog } from './template-dialogs';
import { TemplateHelp } from './template-help';
import { TEMPLATE_HOME, usedInHref, usedInName } from './template-homes';
import {
  AUTOMATION_KINDS,
  HAS_SUBJECT,
  KINDS,
  KindTile,
  TEMPLATES_KEY,
  TEMPLATE_ERRORS,
  card,
  dayText,
  fieldCls,
  gold,
  kindBySlug,
  kindOf,
  outlined,
  quiet,
  subtle,
} from './templates-shared';

const GROUPS: { id: 'ALL' | MergeField['group']; label: string }[] = [
  { id: 'ALL', label: 'All Fields' },
  { id: 'CLIENT', label: 'Client' },
  { id: 'COMPANY', label: 'Company' },
  // TP-F09: Tax and Staff fields had no group of their own, only All Fields.
  { id: 'STAFF', label: 'Staff' },
  { id: 'APPOINTMENT', label: 'Appointment' },
  { id: 'INVOICE', label: 'Invoice' },
  { id: 'TAX', label: 'Tax' },
  { id: 'CUSTOM', label: 'Custom' },
];

interface Form {
  name: string;
  /** Y06: what the template is for, shown under its name in the lists. */
  description: string;
  categoryId: string;
  status: 'DRAFT' | 'ACTIVE';
  subject: string;
  body: string;
  access: 'PRIVATE' | 'TEAM' | 'SELECTED';
  shared: string[];
  automations: boolean;
  tags: string[];
  /** TP-F08: the structured kinds' structure (null for the others). */
  structure: StructureDraft | null;
}
const blank = (kind: MessageTemplateKind): Form => ({
  name: '',
  description: '',
  categoryId: '',
  status: 'DRAFT',
  subject: '',
  body: '',
  access: 'TEAM',
  shared: [],
  automations: false,
  tags: [],
  structure: draftOf(kind),
});
/** TP-F06: why a file was not attached, in words the user can act on. */
const MAX_FILES = 10;
const UPLOAD_ERRORS: Record<string, string> = {
  ...DOCUMENT_ERRORS,
  FILE_TYPE_NOT_ALLOWED: 'Attach a PDF, DOCX, XLSX, JPG or PNG file.',
  FILE_TOO_LARGE: 'This file is larger than 10 MB. Choose a smaller file.',
  UPLOAD_FAILED:
    'The file could not be sent to storage. Check your connection and try again; if it keeps failing, tell your administrator.',
  ...TEMPLATE_ERRORS,
};
const REJECTED: Record<'type' | 'size' | 'count', (name: string) => string> = {
  type: (name) => `${name} is not a PDF, DOCX, XLSX, JPG or PNG file.`,
  size: (name) => `${name} is larger than 10 MB.`,
  count: () => `A template holds at most ${MAX_FILES} files.`,
};

const fromDetail = (d: MessageTemplateDetail): Form => ({
  name: d.name,
  description: d.description ?? '',
  categoryId: d.category?.id ?? '',
  status: d.status === 'ACTIVE' ? 'ACTIVE' : 'DRAFT',
  subject: d.subject ?? '',
  body: d.body,
  access: d.access,
  shared: d.sharedWith.map((m) => m.userId),
  automations: d.includeInAutomations,
  tags: d.tags,
  structure: draftOf(d.kind, d),
});

/** Y04/Y09: what a use was for, in the editor's Recent Uses. */
const USE_PURPOSE = {
  COMMUNICATION: 'Communication',
  MESSAGE: 'Message',
  AUTOMATION: 'Automation',
  WORKFLOW: 'Workflow',
} as const;

/** /templates/new and /templates/[id]/edit. */
export function TemplateEditorScreen({ id, kindSlug }: { id?: string; kindSlug?: string }) {
  // A new template has nothing to load: null, since a query may not answer undefined (the
  // console's "Query data cannot be undefined" on /templates/new).
  const detail = useApiQuery([...TEMPLATES_KEY, 'detail', id ?? 'new'], async () =>
    id ? api.templates.get(id) : null,
  );
  // R01: a template that cannot be opened goes back to the list it was opened from.
  const back = safeOrigin(useSearchParams().get(ORIGIN_PARAM)) ?? '/templates';
  if (id && !detail.data) {
    return (
      <div className="flex flex-col gap-4">
        <Link href={back} className="flex w-fit items-center gap-2 text-sm font-medium text-link">
          <ArrowLeft aria-hidden weight="bold" className="size-4" /> Back to Templates
        </Link>
        <p className={`${card} ${quiet}`}>
          {detail.isError ? 'This template is not available right now.' : 'Loading…'}
        </p>
      </div>
    );
  }
  const kind: MessageTemplateKind =
    detail.data?.kind ??
    kindBySlug(kindSlug ?? '')?.kind ??
    KINDS.find((k) => k.kind === kindSlug)?.kind ??
    'EMAIL';
  return (
    <Editor key={id ?? `new-${kind}`} id={id} kind={kind} initial={detail.data ?? undefined} />
  );
}

function Editor({
  id,
  kind,
  initial,
}: {
  id: string | undefined;
  kind: MessageTemplateKind;
  initial: MessageTemplateDetail | undefined;
}) {
  const router = useRouter();
  const meta = kindOf(kind);
  // TP-F01: opened from the overview or a library (`?from=`, SH1), Cancel, the breadcrumb and
  // Archive return to that exact list, and a save or a duplicate keeps the way back.
  const from = safeOrigin(useSearchParams().get(ORIGIN_PARAM));
  const library = `/templates/library/${meta.slug}`;
  const sameList = (base: string) =>
    from !== null && (from === base || from.startsWith(`${base}?`)) ? from : null;
  const toOverview = sameList('/templates') ?? '/templates';
  const toLibrary = sameList(library) ?? library;
  const toOrigin = from ?? library;
  const keepOrigin = (href: string) => (from ? withOrigin(href, from) : href);
  const [saved, setSaved] = useState<MessageTemplateDetail | undefined>(initial);
  const [form, setForm] = useState<Form>(() => (initial ? fromDetail(initial) : blank(kind)));
  const [baseline, setBaseline] = useState(() =>
    JSON.stringify(initial ? fromDetail(initial) : blank(kind)),
  );
  const [errors, setErrors] = useState<Partial<Record<'name' | 'subject' | 'body', string>>>({});
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const [preview, setPreview] = useState(false);
  const [impact, setImpact] = useState<string>();
  // R3-R10: restoring an older text changes what automations send; confirm first, as a save does.
  const [restoreImpact, setRestoreImpact] = useState<{ version: number; text: string }>();
  const [archiving, setArchiving] = useState(false);
  // TP-F07: images, alignment and a call-to-action button in the rich content.
  const images = useContentImages();
  const buttons = useButtonDialog();
  const [tagText, setTagText] = useState('');
  const [fieldSearch, setFieldSearch] = useState('');
  const [group, setGroup] = useState<(typeof GROUPS)[number]['id']>('ALL');
  const [target, setTarget] = useState<'subject' | 'body'>('body');
  const [uploading, setUploading] = useState(false);
  /** TP-F05: where Cancel or the breadcrumb go once Discard is chosen. */
  const [leaving, setLeaving] = useState<string>();
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const set = (change: Partial<Form>) => setForm((cur) => ({ ...cur, ...change }));
  const dirty = JSON.stringify(form) !== baseline;
  const hasSubject = HAS_SUBJECT.includes(kind);
  const eligible = AUTOMATION_KINDS.includes(kind);
  // CM-F12: Owner and Admin make a template active; Staff save drafts (and keep an active one).
  const { role } = useFirm();
  const can = useMyGrants();
  // M19: who holds Approve on Templates (by default the Owner and Admins).
  const canActivate = role === 'OWNER' || can('TEMPLATES', 'APPROVE') || saved?.status === 'ACTIVE';

  // M19: a new template, a duplicate, an archive or a restore need create; a saved one needs edit.
  const { canUse, canCreate, canEdit } = useTemplateGrants();
  const maySave = saved ? canEdit : canCreate;

  // TP-F05: unsaved work asks before it is lost: closing or reloading the tab (the browser's
  // words), the shared Back bar (SH1), and Cancel or the breadcrumb (Stay or Discard).
  useUnsavedChanges(dirty);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const guard = (href: string) => (event: MouseEvent) => {
    if (!dirty) {
      // Back where it came from, at the place it was scrolled to.
      markReturn(href);
      return;
    }
    event.preventDefault();
    setLeaving(href);
  };

  const cats = useApiQuery([...TEMPLATES_KEY, 'categories', kind], () =>
    api.templates.categories({ kind }),
  );
  const fields = useApiQuery([...TEMPLATES_KEY, 'merge-fields'], () => api.templates.mergeFields());
  const team = useApiQuery([...TEMPLATES_KEY, 'members'], () => api.team.list());
  const versions = useApiQuery(
    [...TEMPLATES_KEY, 'versions', id ?? 'none', saved?.version ?? 0],
    async () => (id ? api.templates.versions(id) : []),
  );
  const options = { invalidate: [...TEMPLATES_KEY] };
  const fail = (e: unknown) =>
    setMessage({ text: errorMessage(e, TEMPLATE_ERRORS), tone: 'error' });

  const check = (status: Form['status']): boolean => {
    const e: typeof errors = {};
    if (!form.name.trim()) e.name = 'Enter the template name';
    if (hasSubject && status === 'ACTIVE' && !form.subject.trim()) e.subject = 'Add a subject line';
    if (!form.body.replace(/<[^>]+>/g, '').trim()) e.body = 'Write the template';
    setErrors(e);
    return Object.keys(e).length === 0;
  };
  const save = useApiMutation(async (v: { status: Form['status']; confirm: boolean }) => {
    const common = {
      categoryId: form.categoryId || null,
      name: form.name.trim(),
      description: form.description.trim() || null,
      subject: hasSubject ? form.subject.trim() || null : null,
      body: form.body,
      status: v.status,
      access: form.access,
      sharedWithUserIds: form.access === 'SELECTED' ? form.shared : [],
      // TP-Y03: a tag still typed (no Enter yet) is kept, not lost on Save.
      tags: withTyped(form.tags, tagText),
      includeInAutomations: eligible ? form.automations : false,
      ...structurePayload(form.structure),
    };
    const d = saved
      ? await api.templates.update(saved.id, {
          ...common,
          etag: saved.etag,
          ...(v.confirm ? { confirmAutomationImpact: true } : {}),
        })
      : await api.templates.create({ kind, ...common });
    // TP-F08: the module template it stands for has its own route, after the template is saved.
    const target = linkTarget(form.structure);
    if (target === undefined || target === (d.linkedTemplate?.id ?? null)) return d;
    return api.templates.setLinkedTemplate(d.id, { moduleTemplateId: target, etag: d.etag });
  }, options);
  const doSave = (status: Form['status'], confirm = false) => {
    if (!check(status)) return;
    save.mutate(
      { status, confirm },
      {
        onSuccess: (d) => {
          setImpact(undefined);
          setSaved(d);
          const next = {
            ...form,
            status: d.status === 'ACTIVE' ? ('ACTIVE' as const) : ('DRAFT' as const),
            // A tag typed but not added went in with the save (TP-Y03).
            tags: d.tags,
            structure: draftOf(d.kind, d),
          };
          setTagText('');
          setForm(next);
          setBaseline(JSON.stringify(next));
          setMessage({
            text: status === 'DRAFT' ? 'Draft saved.' : 'Template saved.',
            tone: 'success',
          });
          if (!id) router.replace(keepOrigin(`/templates/${d.id}/edit`));
        },
        onError: (e) => {
          if (e instanceof ApiRequestError && e.code === 'AUTOMATION_IN_USE') setImpact(e.message);
          else fail(e);
        },
      },
    );
  };
  const duplicate = useApiMutation(
    () => api.templates.duplicate((saved as MessageTemplateDetail).id),
    options,
  );
  const restoreVersion = useApiMutation(
    ({ version, confirm }: { version: number; confirm: boolean }) =>
      api.templates.restoreVersion(
        (saved as MessageTemplateDetail).id,
        version,
        confirm ? { confirmAutomationImpact: true } : {},
      ),
    options,
  );
  const doRestore = (version: number, confirm = false) =>
    restoreVersion.mutate(
      { version, confirm },
      {
        onSuccess: (d) => {
          setRestoreImpact(undefined);
          setSaved(d);
          const f = fromDetail(d);
          setForm(f);
          setBaseline(JSON.stringify(f));
          setMessage({ text: `Version ${version} restored as a new version.`, tone: 'success' });
        },
        onError: (e) => {
          if (e instanceof ApiRequestError && e.code === 'AUTOMATION_IN_USE')
            setRestoreImpact({ version, text: e.message });
          else fail(e);
        },
      },
    );

  /** Insert a merge field where the cursor is: the subject line or the content. */
  const insert = (token: string) => {
    if (target === 'subject' && subjectRef.current) {
      const el = subjectRef.current;
      const start = el.selectionStart ?? form.subject.length;
      const end = el.selectionEnd ?? start;
      set({ subject: `${form.subject.slice(0, start)}${token}${form.subject.slice(end)}` });
      return;
    }
    const area = bodyRef.current?.querySelector<HTMLElement>('[contenteditable="true"]');
    if (area && document.activeElement === area) document.execCommand('insertText', false, token);
    else
      set({
        body: `${form.body}${form.body.endsWith('>') || form.body === '' ? '<p>' : ' '}${token}${form.body.endsWith('>') || form.body === '' ? '</p>' : ''}`,
      });
  };

  const shownFields = (fields.data ?? []).filter(
    (f) =>
      (group === 'ALL' || f.group === group) &&
      (!fieldSearch.trim() ||
        `${f.key} ${f.label}`.toLowerCase().includes(fieldSearch.trim().toLowerCase())),
  );
  const addTag = () => {
    set({ tags: withTyped(form.tags, tagText) });
    setTagText('');
  };
  const members = (team.data ?? []).filter((m) => m.status === 'ACTIVE');
  const unknown = saved?.mergeFields.unknown ?? [];

  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="template-editor">
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-sm">
        <Link href={toOverview} className="text-link" onClick={guard(toOverview)}>
          Templates
        </Link>
        <span aria-hidden className="text-muted">
          ›
        </span>
        <Link href={toLibrary} className="text-link" onClick={guard(toLibrary)}>
          {meta.title}
        </Link>
        <span aria-hidden className="text-muted">
          ›
        </span>
        <span className="font-semibold text-heading">
          {id ? 'Edit Template' : 'Create Template'}
        </span>
      </nav>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <KindTile kind={kind} size="lg" />
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 font-display text-3xl font-bold text-heading sm:text-4xl">
              <span data-testid="editor-title">
                {id ? 'Edit' : 'Create'} {meta.noun} Template
              </span>
              <TemplateHelp area="details" />
            </h1>
            <p className="text-base text-muted">
              Design a reusable {meta.noun.toLowerCase()} template for clients, leads, or your team.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className={outlined}
            disabled={!saved}
            title={saved ? undefined : 'Save the template to preview it'}
            onClick={() => setPreview(true)}
          >
            <Eye aria-hidden weight="fill" className="size-4" /> Preview Template
          </button>
          <button
            type="button"
            className={gold}
            disabled={!saved}
            title={saved ? undefined : 'Save the template to send a test'}
            onClick={() => setPreview(true)}
          >
            <PaperPlaneTilt aria-hidden weight="fill" className="size-4" /> Test Send
          </button>
          <TemplateHelp area="preview" />
        </div>
      </header>
      {message ? (
        <Toast message={message.text} tone={message.tone} onDismiss={() => setMessage(undefined)} />
      ) : null}
      {unknown.length > 0 ? (
        <p
          role="alert"
          className="rounded-lg bg-warning-soft p-3 text-sm text-warning"
          data-testid="unknown-fields"
        >
          Unknown merge fields in this template: {unknown.map((u) => `[${u}]`).join(', ')}. They
          will not be filled in.
        </p>
      ) : null}
      {saved?.status === 'ARCHIVED' ? (
        <p className="rounded-lg bg-info-soft p-3 text-sm text-info">
          This template is archived. Restore it from the library to edit it.
        </p>
      ) : null}
      {canUse && !maySave ? (
        <p className="rounded-lg bg-info-soft p-3 text-sm text-info" data-testid="view-only">
          {saved
            ? 'You can view this template. Your role cannot change it.'
            : 'Your role cannot create templates.'}
        </p>
      ) : null}

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <section
          className={`${card} flex flex-col gap-4`}
          aria-label="Template content"
          data-testid="editor-main"
        >
          <div className="grid gap-3 md:grid-cols-[2fr_1.5fr_1fr]">
            <Input
              label="Template Name *"
              value={form.name}
              maxLength={200}
              onChange={(e) => set({ name: e.target.value })}
              {...(errors.name ? { error: errors.name } : {})}
            />
            {/* Y06: what it is for, shown under its name in the library and Recent (optional). */}
            <div className="md:col-span-3 md:row-start-2">
              <Input
                label="Description"
                value={form.description}
                maxLength={500}
                hint="What this template is for. Shown under its name in the lists; up to 500 characters."
                onChange={(e) => set({ description: e.target.value })}
              />
            </div>
            <Select
              label="Category"
              value={form.categoryId}
              onChange={(e) => set({ categoryId: e.target.value })}
              options={[
                { value: '', label: 'No category' },
                ...(saved?.category && !(cats.data ?? []).some((c) => c.id === saved.category?.id)
                  ? [{ value: saved.category.id, label: saved.category.name }]
                  : []),
                ...(cats.data ?? []).map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
            <Select
              label="Status"
              value={form.status}
              onChange={(e) => set({ status: e.target.value as Form['status'] })}
              options={[
                { value: 'DRAFT', label: 'Draft' },
                ...(canActivate ? [{ value: 'ACTIVE', label: 'Active' }] : []),
              ]}
            />
          </div>
          {canActivate ? null : (
            <p className="-mt-2 text-xs text-muted" data-testid="activate-note">
              Only an Owner, an Admin or someone with the Approve permission can activate a
              template. Save it as a draft and ask one of them to activate it.
            </p>
          )}
          {hasSubject ? (
            <div className="flex flex-col gap-1">
              <label htmlFor="te-subject" className="text-sm font-medium text-text">
                Subject Line <span className="text-danger">*</span>
              </label>
              <input
                id="te-subject"
                ref={subjectRef}
                value={form.subject}
                maxLength={300}
                onFocus={() => setTarget('subject')}
                onChange={(e) => set({ subject: e.target.value })}
                className={fieldCls}
              />
              {errors.subject ? <p className="text-xs text-danger">{errors.subject}</p> : null}
            </div>
          ) : null}
          <div ref={bodyRef} onFocusCapture={() => setTarget('body')}>
            {kind === 'SMS' ? (
              <div>
                <Textarea
                  label="Message *"
                  value={form.body}
                  rows={6}
                  maxLength={1000}
                  onChange={(e) => set({ body: e.target.value })}
                  onFocus={() => setTarget('body')}
                  {...(errors.body ? { error: errors.body } : {})}
                />
                {/* R02: parts as carriers count them (GSM-7 or Unicode), not length / 160. */}
                <p className="mt-1 text-xs text-muted" data-testid="sms-count">
                  {smsCountText(form.body)}. Plain text only.
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                {images.fileInput}
                <RichTextEditor
                  label={`${meta.noun} Content`}
                  required
                  value={form.body}
                  onChange={(html) => set({ body: html })}
                  maxLength={50_000}
                  imageSizing={IMAGE_SIZING}
                  onInsertImage={images.insert}
                  textAlign
                  onInsertButton={buttons.ask}
                  {...(errors.body ? { error: errors.body } : {})}
                />
                {images.busy ? <p className="text-xs text-muted">Uploading the image…</p> : null}
                {images.problem ? (
                  <p role="alert" className="text-xs text-danger">
                    {images.problem}
                  </p>
                ) : null}
                {buttons.dialog}
              </div>
            )}
          </div>
        </section>

        <aside
          className={`${card} flex flex-col gap-3`}
          aria-label="Merge Fields"
          data-testid="merge-panel"
        >
          <h2 className="flex items-center gap-2 font-display text-lg font-bold text-heading">
            Merge Fields <TemplateHelp area="mergeFields" />
          </h2>
          <Input
            label="Search merge fields"
            hideLabel
            placeholder="Search merge fields…"
            value={fieldSearch}
            onChange={(e) => setFieldSearch(e.target.value)}
          />
          <div role="tablist" aria-label="Merge field groups" className="flex flex-wrap gap-1">
            {GROUPS.map((g) => (
              <button
                key={g.id}
                type="button"
                role="tab"
                aria-selected={group === g.id}
                onClick={() => setGroup(g.id)}
                className={`rounded-md px-2 py-1 text-xs font-medium ${group === g.id ? 'bg-warning-soft text-heading' : 'bg-canvas text-text hover:bg-folder-surface'}`}
              >
                {g.label}
              </button>
            ))}
          </div>
          <ul
            className="max-h-96 overflow-auto rounded-lg border border-divider"
            data-testid="merge-list"
          >
            {shownFields.length === 0 ? (
              <li className="p-3 text-sm text-muted">
                {fields.isPending
                  ? 'Loading…'
                  : fields.isError
                    ? 'Merge fields are not available right now.'
                    : 'No merge fields match.'}
              </li>
            ) : (
              shownFields.map((f) => (
                <li key={f.token} className="border-t border-divider first:border-t-0">
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => insert(f.token)}
                    aria-label={`Insert ${f.token}`}
                    className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm hover:bg-canvas"
                  >
                    <span className="min-w-0">
                      <span className="block font-semibold text-heading">{f.token}</span>
                      <span className="block truncate text-xs text-muted">{f.label}</span>
                    </span>
                    <Copy aria-hidden weight="regular" className="size-4 shrink-0 text-muted" />
                  </button>
                </li>
              ))
            )}
          </ul>
        </aside>
      </div>

      {form.structure && hasStructure(kind) ? (
        <StructurePanel
          kind={kind}
          templateId={saved?.id}
          value={form.structure}
          onChange={(structure) => set({ structure })}
          disabled={saved?.status === 'ARCHIVED'}
        />
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <section className={card} aria-label="Attachments" data-testid="attachments">
          <h2 className="mb-2 flex items-center gap-2 font-display text-lg font-bold text-heading">
            <span>
              Attachments <span className="text-sm font-normal text-muted">(Optional)</span>
            </span>
            <TemplateHelp area="attachments" />
          </h2>
          {saved ? (
            <>
              <FileDropzone
                label="Template attachments"
                multiple
                accept={[...TEMPLATE_ATTACHMENT_ACCEPT]}
                maxBytes={TEMPLATE_ATTACHMENT_MAX_BYTES}
                hints={['PDF, DOCX, XLSX, JPG, PNG (Max 10MB per file)']}
                disabled={uploading || saved.status === 'ARCHIVED'}
                onReject={(r) =>
                  setMessage({
                    text: r[0]
                      ? REJECTED[r[0].reason](r[0].file.name)
                      : 'That file cannot be attached.',
                    tone: 'error',
                  })
                }
                onFiles={async (files) => {
                  setUploading(true);
                  try {
                    for (const file of files) {
                      await uploadFile(file, {
                        start: (facts) => api.templates.startAttachment(saved.id, facts),
                        finish: (uploadToken) => api.templates.confirmAttachment({ uploadToken }),
                        maxBytes: TEMPLATE_ATTACHMENT_MAX_BYTES,
                      });
                    }
                    setSaved(await api.templates.get(saved.id));
                    setMessage({ text: 'Attachment added.', tone: 'success' });
                  } catch (e) {
                    setMessage({ text: errorMessage(e, UPLOAD_ERRORS), tone: 'error' });
                  } finally {
                    setUploading(false);
                  }
                }}
              />
              {saved.attachments.length > 0 ? (
                <ul className="mt-3 flex flex-col">
                  {saved.attachments.map((a) => (
                    <li
                      key={a.id}
                      className="flex items-center justify-between gap-2 border-t border-divider py-1.5 text-sm first:border-t-0"
                    >
                      <span className="min-w-0 truncate text-heading">{a.fileName}</span>
                      <span className="shrink-0 text-xs text-muted">
                        {Math.max(1, Math.round(a.sizeBytes / 1024))} KB
                      </span>
                      <button
                        type="button"
                        aria-label={`Download ${a.fileName}`}
                        className="text-link"
                        onClick={async () => {
                          try {
                            const link = await api.templates.attachmentLink(saved.id, a.id);
                            // Mock mode's link has no storage behind it (as Settings > Payments).
                            if (link.url.startsWith('mock:'))
                              setMessage({
                                text: `${a.fileName} is ready to download.`,
                                tone: 'success',
                              });
                            else window.location.assign(link.url);
                          } catch (e) {
                            setMessage({ text: errorMessage(e, UPLOAD_ERRORS), tone: 'error' });
                          }
                        }}
                      >
                        <DownloadSimple aria-hidden weight="bold" className="size-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${a.fileName}`}
                        className="text-danger"
                        onClick={async () => {
                          try {
                            await api.templates.removeAttachment(saved.id, a.id);
                            setSaved(await api.templates.get(saved.id));
                          } catch (e) {
                            fail(e);
                          }
                        }}
                      >
                        <Trash aria-hidden weight="fill" className="size-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : (
            <p className={quiet}>Save the template first, then add attachments.</p>
          )}
        </section>

        <section
          className={`${card} flex flex-col gap-3`}
          aria-label="Template Settings"
          data-testid="settings"
        >
          <h2 className="flex items-center gap-2 font-display text-lg font-bold text-heading">
            Template Settings <TemplateHelp area="access" />
          </h2>
          <Select
            label="Who Can Use This Template"
            value={form.access}
            onChange={(e) => set({ access: e.target.value as Form['access'] })}
            options={[
              { value: 'PRIVATE', label: 'Only me' },
              { value: 'TEAM', label: 'All Team Members' },
              { value: 'SELECTED', label: 'Selected people' },
            ]}
          />
          {form.access === 'SELECTED' ? (
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-sm font-medium text-text">Share with</legend>
              {members.map((m) => (
                <Checkbox
                  key={m.user.id}
                  label={m.user.name}
                  checked={form.shared.includes(m.user.id)}
                  onChange={(e) =>
                    set({
                      shared: e.target.checked
                        ? [...form.shared, m.user.id]
                        : form.shared.filter((x) => x !== m.user.id),
                    })
                  }
                />
              ))}
            </fieldset>
          ) : null}
          <div className="flex items-center gap-2">
            <Checkbox
              label="Include in Automations"
              checked={eligible && form.automations}
              disabled={!eligible}
              onChange={(e) => set({ automations: e.target.checked })}
            />
            <TemplateHelp area="automations" />
          </div>
          {!eligible ? (
            <p className="-mt-2 text-xs text-muted" data-testid="automation-ineligible">
              {/* P04: why, in the kind's own terms (AUTOMATION_TEMPLATE_KINDS, packages/types). */}
              {kind === 'ANNOUNCEMENT' || kind === 'CAMPAIGN'
                ? 'Automations send one client a message about their own event; an announcement or a campaign goes to many clients at once, by hand, from Communications.'
                : 'This kind of template is started by hand, so automations cannot use it.'}
            </p>
          ) : form.status === 'DRAFT' && form.automations ? (
            <p className="-mt-2 text-xs text-muted">
              A draft is not offered to automations until it is active.
            </p>
          ) : null}
          {saved ? (
            <Checkbox
              label="Add to Favorites"
              checked={saved.favorite}
              onChange={async (e) => {
                try {
                  setSaved(
                    e.target.checked
                      ? await api.templates.favorite(saved.id)
                      : await api.templates.unfavorite(saved.id),
                  );
                } catch (err) {
                  fail(err);
                }
              }}
            />
          ) : null}
          <div>
            <span className="flex items-center gap-2">
              <label htmlFor="te-tags" className="text-sm font-medium text-text">
                Tags (Optional)
              </label>
              <TemplateHelp area="tags" />
            </span>
            <input
              id="te-tags"
              value={tagText}
              maxLength={40}
              placeholder="Add a tag and press Enter…"
              onChange={(e) => setTagText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addTag();
                }
              }}
              className={fieldCls}
              aria-describedby="te-tags-hint"
            />
            <p id="te-tags-hint" className="mt-1 text-xs text-muted">
              Press Enter to add a tag. One still typed is added when you save.
            </p>
            {form.tags.length > 0 ? (
              <ul className="mt-2 flex flex-wrap gap-2">
                {form.tags.map((t) => (
                  <li
                    key={t}
                    className="flex items-center gap-1 rounded-md bg-warning-soft px-2 py-1 text-xs text-heading"
                  >
                    {t}
                    <button
                      type="button"
                      aria-label={`Remove tag ${t}`}
                      onClick={() => set({ tags: form.tags.filter((x) => x !== t) })}
                    >
                      <X aria-hidden weight="bold" className="size-3" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </section>
      </div>

      {saved && (versions.data ?? []).length > 0 ? (
        <section className={card} aria-label="Version history" data-testid="versions">
          <h2 className="mb-2 flex items-center gap-2 font-display text-lg font-bold text-heading">
            Version History <TemplateHelp area="versions" />
          </h2>
          <ul>
            {(versions.data ?? []).slice(0, 6).map((v) => (
              <li
                key={v.version}
                className="flex flex-wrap items-center justify-between gap-2 border-t border-divider py-1.5 text-sm first:border-t-0"
              >
                <span className="text-heading">
                  Version {v.version} · {v.name}
                </span>
                <span className="text-xs text-muted">
                  {dayText(v.savedAt)} · {v.savedBy.name}
                </span>
                {v.version === saved.version ? (
                  <span className="text-xs text-muted">Current</span>
                ) : canCreate ? (
                  <button
                    type="button"
                    className="text-sm font-medium text-link"
                    onClick={() => doRestore(v.version)}
                  >
                    Restore<span className="sr-only"> version {v.version}</span>
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {saved && TEMPLATE_HOME[kind] ? (
        // Templates M01: where staff choose this kind of template, with a way there.
        <section className={card} aria-label="Where it is used" data-testid="template-home">
          <h2 className="mb-1 font-display text-lg font-bold text-heading">Where It Is Used</h2>
          <p className="mb-2 text-sm text-muted">{TEMPLATE_HOME[kind].where}</p>
          <OriginLink
            href={TEMPLATE_HOME[kind].href}
            className="text-sm font-medium text-link"
            onClick={guard(TEMPLATE_HOME[kind].href)}
          >
            Open in {TEMPLATE_HOME[kind].module}
          </OriginLink>
        </section>
      ) : null}

      {saved && saved.recentUses.length > 0 ? (
        <section className={card} aria-label="Recent uses" data-testid="recent-uses">
          <h2 className="mb-2 flex items-center gap-2 font-display text-lg font-bold text-heading">
            Recent Uses <TemplateHelp area="uses" />
          </h2>
          <p className="mb-1 text-sm text-muted">
            Used {saved.useCount} time{saved.useCount === 1 ? '' : 's'}; the latest are below.
          </p>
          <ul>
            {saved.recentUses.map((u, i) => (
              <li
                key={`${u.usedAt}-${i}`}
                className="flex flex-wrap items-center justify-between gap-2 border-t border-divider py-1.5 text-sm first:border-t-0"
              >
                <span className="text-heading">
                  Version {u.version} · {USE_PURPOSE[u.purpose]}
                </span>
                <span className="text-xs text-muted">
                  {u.usedIn ? `Used in ${usedInName(u.usedIn.module)} · ` : ''}
                  {dayText(u.usedAt)} · {u.usedBy?.name ?? 'Automation'}
                </span>
                {/* Templates M01: open the record it was used on, where it has a page. */}
                {usedInHref(u.usedIn) ? (
                  <OriginLink
                    href={usedInHref(u.usedIn)!}
                    className="text-sm font-medium text-link"
                    onClick={guard(usedInHref(u.usedIn)!)}
                  >
                    Open<span className="sr-only"> where version {u.version} was used</span>
                  </OriginLink>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <footer className="flex flex-wrap items-center justify-between gap-3">
        <Link href={toOrigin} className={subtle} onClick={guard(toOrigin)}>
          Cancel
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          {maySave ? (
            <button
              type="button"
              className={outlined}
              disabled={save.isPending}
              onClick={() => doSave('DRAFT')}
              data-testid="save-draft"
            >
              <FloppyDisk aria-hidden weight="fill" className="size-4" /> Save as Draft
            </button>
          ) : null}
          {saved && canCreate ? (
            <>
              <button
                type="button"
                className={outlined}
                disabled={duplicate.isPending}
                onClick={() =>
                  duplicate.mutate(undefined, {
                    onSuccess: (d) => router.push(keepOrigin(`/templates/${d.id}/edit`)),
                    onError: fail,
                  })
                }
              >
                <Copy aria-hidden weight="fill" className="size-4" /> Duplicate Template
              </button>
              {saved.status !== 'ARCHIVED' ? (
                <button
                  type="button"
                  className={`${subtle} text-danger`}
                  onClick={() => setArchiving(true)}
                >
                  Archive
                </button>
              ) : null}
            </>
          ) : null}
          {maySave ? (
            <button
              type="button"
              className={gold}
              disabled={save.isPending || saved?.status === 'ARCHIVED'}
              onClick={() =>
                doSave(form.status === 'DRAFT' && !saved && canActivate ? 'ACTIVE' : form.status)
              }
              data-testid="save-template"
            >
              <FloppyDisk aria-hidden weight="fill" className="size-5" /> Save Template
            </button>
          ) : null}
        </div>
      </footer>
      {preview && saved ? (
        <PreviewDialog
          template={saved}
          draft={
            dirty
              ? { subject: hasSubject ? form.subject.trim() || null : null, body: form.body }
              : undefined
          }
          onClose={() => setPreview(false)}
        />
      ) : null}
      {leaving ? (
        <Modal
          open
          title="Leave without saving?"
          subtitle="Your changes to this template are not saved."
          onClose={() => setLeaving(undefined)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setLeaving(undefined)}>
                Stay
              </Button>
              <Button
                onClick={() => {
                  const to = leaving;
                  setLeaving(undefined);
                  setBaseline(JSON.stringify(form));
                  markReturn(to);
                  router.push(to);
                }}
              >
                Discard
              </Button>
            </>
          }
        >
          <p className="text-sm text-text">
            Stay keeps everything you entered. Discard leaves; what was saved before stays as it
            was.
          </p>
        </Modal>
      ) : null}
      {impact ? (
        <Modal
          open
          title="Save changes?"
          subtitle={saved?.name}
          onClose={() => setImpact(undefined)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setImpact(undefined)}>
                Keep Editing
              </Button>
              <Button onClick={() => doSave(form.status, true)}>Save Anyway</Button>
            </>
          }
        >
          <p role="alert" className="text-sm text-warning" data-testid="automation-warning">
            {impact} Changing it affects what those automations send.
          </p>
        </Modal>
      ) : null}
      {restoreImpact ? (
        <Modal
          open
          title={`Restore version ${restoreImpact.version}?`}
          subtitle={saved?.name}
          onClose={() => setRestoreImpact(undefined)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setRestoreImpact(undefined)}>
                Keep Current Version
              </Button>
              <Button
                disabled={restoreVersion.isPending}
                onClick={() => doRestore(restoreImpact.version, true)}
              >
                Restore Anyway
              </Button>
            </>
          }
        >
          <p role="alert" className="text-sm text-warning" data-testid="restore-automation-warning">
            {restoreImpact.text} Restoring an older version changes what those automations send.
          </p>
        </Modal>
      ) : null}
      {archiving && saved ? (
        <ArchiveDialog
          template={saved}
          onClose={() => setArchiving(false)}
          onDone={() => {
            // Archived: nothing is left to lose, so the unsaved-work question stays quiet.
            setBaseline(JSON.stringify(form));
            markReturn(toOrigin);
            router.push(toOrigin);
          }}
        />
      ) : null}
    </div>
  );
}
