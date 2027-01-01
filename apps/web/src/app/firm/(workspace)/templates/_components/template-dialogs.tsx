'use client';

import {
  TEMPLATE_IMPORT_MAX_BYTES,
  TEMPLATE_IMPORT_MAX_CHARS,
  TEMPLATE_DOCX_TYPE,
  type MergeField,
  type MessageTemplateKind,
  type MessageTemplateRow,
} from '@firmivra/types';
import { Button, Checkbox, FileDropzone, Input, Modal, Select, Textarea } from '@firmivra/ui';
import { ArrowDown, ArrowUp, PencilSimple, Trash, Warning } from '@phosphor-icons/react';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { uploadFile } from '../../../../../lib/upload';
import { KINDS, TEMPLATES_KEY, TEMPLATE_ERRORS, kindOf, quiet } from './templates-shared';
import { StructurePreview } from './structure-panel';
import { brandedHtml, HtmlFrame, printHtml } from './html-preview';
import { type TemplateHelpArea, TemplateHelp } from './template-help';

const GROUP_LABEL: Record<MergeField['group'], string> = {
  CLIENT: 'Client',
  COMPANY: 'Company',
  STAFF: 'Staff',
  APPOINTMENT: 'Appointment',
  INVOICE: 'Invoice',
  TAX: 'Tax',
  WORKFLOW: 'Workflow',
  CUSTOM: 'Custom',
};

/** A tool dialog's line under its title, with the Help icon of its area (TP-F02). */
export function DialogLead({ area, children }: { area: TemplateHelpArea; children: string }) {
  return (
    <p className="-mt-5 mb-4 flex items-center gap-2 text-sm text-muted">
      {children} <TemplateHelp area={area} />
    </p>
  );
}

/** Preview with sample data: unresolved merge fields are flagged, and a test send never changes the template. */
export function PreviewDialog({
  template,
  draft,
  onClose,
}: {
  template: Pick<MessageTemplateRow, 'id' | 'name' | 'kind'>;
  /** TP-F04: the editor's unsaved subject and content, shown instead of the saved ones. */
  draft?: { subject: string | null; body: string };
  onClose: () => void;
}) {
  // R3-R03: a selected client is a live preview; no client is sample data.
  const [clientId, setClientId] = useState('');
  const [clientSearch, setClientSearch] = useState('');
  const clients = useApiQuery(['clients', 'list', 'template-preview', clientSearch.trim()], () =>
    api.clients.list({ limit: 20, ...(clientSearch.trim() && { search: clientSearch.trim() }) }),
  );
  const preview = useApiQuery(
    [
      ...TEMPLATES_KEY,
      'preview',
      template.id,
      clientId || 'sample',
      draft ? JSON.stringify(draft) : 'saved',
    ],
    () =>
      api.templates.preview(template.id, {
        ...(clientId && { clientId }),
        ...(draft && { draft }),
      }),
  );
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState<{ text: string; ok: boolean }>();
  const channel = template.kind === 'SMS' ? 'SMS' : 'EMAIL';
  const send = useApiMutation(
    () =>
      api.templates.testSend(template.id, {
        channel,
        ...(channel === 'EMAIL' ? { toEmail: email.trim() } : { toPhone: phone.trim() }),
      }),
    {},
  );
  const p = preview.data;
  return (
    <Modal
      open
      title="Preview"
      subtitle={`${template.name} · ${draft ? 'your unsaved changes, ' : ''}${clientId ? 'selected client' : 'sample data'}`}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <DialogLead area="preview">
        {clientId
          ? 'Live values for the selected client. Preview sends nothing.'
          : 'Sample data only. Preview sends nothing.'}
      </DialogLead>
      <div className="flex flex-col gap-3" data-testid="preview-dialog">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Input
              label="Find a client"
              type="search"
              value={clientSearch}
              onChange={(e) => setClientSearch(e.target.value)}
              placeholder="Name, email or phone"
            />
          </div>
          <div className="sm:w-64">
            <Select
              label="Preview data"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              options={[
                { value: '', label: 'Sample data' },
                ...(clients.data?.items ?? []).map((c) => ({ value: c.id, label: c.displayName })),
              ]}
            />
          </div>
        </div>
        {!p ? (
          <p className={quiet}>
            {preview.isError ? 'The preview is not available right now.' : 'Loading…'}
          </p>
        ) : (
          <>
            {p.unresolved.length > 0 ? (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-lg bg-warning-soft p-3 text-sm text-warning"
                data-testid="unresolved"
              >
                <Warning aria-hidden weight="fill" className="mt-0.5 size-4 shrink-0" />
                Unresolved merge fields: {p.unresolved.map((u) => `[${u}]`).join(', ')}. Do not send
                this to a client until they are fixed.
              </p>
            ) : null}
            {p.withheld?.length ? (
              <p
                className="flex items-start gap-2 rounded-lg bg-info-soft p-3 text-sm text-info"
                data-testid="withheld"
              >
                <Warning aria-hidden weight="fill" className="mt-0.5 size-4 shrink-0" />
                Kept out of texts: {p.withheld.map((u) => `[${u}]`).join(', ')}. A text message is
                not secure, so these are never filled in an SMS. Share them through the client
                portal.
              </p>
            ) : null}
            {p.recipient ? (
              <p className="text-sm text-heading" data-testid="preview-recipient">
                <span className="font-semibold">To: </span>
                {p.recipient.name}
                {template.kind === 'SMS'
                  ? ` · ${p.recipient.phone ?? 'no mobile number on file'}`
                  : ` · ${p.recipient.email ?? 'no email on file'}`}
              </p>
            ) : null}
            {p.subject !== null ? (
              <p className="text-sm text-heading">
                <span className="font-semibold">Subject: </span>
                {p.subject}
              </p>
            ) : null}
            {template.kind === 'SMS' ? (
              <div
                className="max-h-80 overflow-auto rounded-lg border border-divider bg-surface p-3 text-sm whitespace-pre-wrap text-heading"
                data-testid="preview-body"
              >
                {p.body.replace(/<[^>]+>/g, '')}
              </div>
            ) : (
              // TP-F07: as an email shows it (images, alignment, the button), in a frame that runs
              // nothing (sandbox); the API cleaned the HTML already.
              // Y10: with the firm's branding as it goes out (a letter's letterhead too).
              <HtmlFrame
                html={p.branding ? brandedHtml(p.body, p.branding) : p.body}
                title={`Content of ${template.name}`}
              />
            )}
            {template.kind === 'INVOICE_PAYMENT' &&
            (p.branding?.footer || p.branding?.disclaimer) ? (
              // R3-R12: these words also go out in the portal or on an invoice, without a footer.
              <p className="text-xs text-muted" data-testid="footer-email-only">
                Shown as an email. Your footer and disclaimer are added only when it is emailed.
              </p>
            ) : null}
            {template.kind === 'LETTER_NOTICE' ? (
              <div>
                <Button
                  variant="secondary"
                  onClick={() =>
                    printHtml(
                      p.branding ? brandedHtml(p.body, p.branding) : p.body,
                      `Print ${template.name}`,
                    )
                  }
                >
                  Print Letter
                </Button>
              </div>
            ) : null}
            {p.sms ? (
              <p className="text-xs text-muted">
                {p.sms.characters} characters, {p.sms.parts} text{' '}
                {p.sms.parts === 1 ? 'part' : 'parts'}.
              </p>
            ) : null}
          </>
        )}
        <StructurePreview templateId={template.id} kind={template.kind} />
        <div className="rounded-lg bg-canvas p-3">
          <h3 className="mb-2 text-sm font-semibold text-heading">Test Send</h3>
          {draft ? (
            <p className="mb-2 text-xs text-muted" data-testid="test-saved-only">
              A test sends the saved template. Save first to test your changes.
            </p>
          ) : null}
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-48 flex-1">
              {channel === 'EMAIL' ? (
                <Input
                  label="Send a test to"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              ) : (
                <Input
                  label="Send a test to (+15551234567)"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              )}
            </div>
            <Button
              disabled={send.isPending || (channel === 'EMAIL' ? !email.trim() : !phone.trim())}
              onClick={() =>
                send.mutate(undefined, {
                  onSuccess: () =>
                    setMessage({ text: 'Test sent. The template was not changed.', ok: true }),
                  onError: (e) => setMessage({ text: errorMessage(e, TEMPLATE_ERRORS), ok: false }),
                })
              }
            >
              Test Send
            </Button>
          </div>
          {message ? (
            <p
              role={message.ok ? 'status' : 'alert'}
              className={`mt-2 text-sm ${message.ok ? 'text-success' : 'text-danger'}`}
            >
              {message.text}
            </p>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

/** Import Template: paste HTML or text; imported markup is cleaned before it is kept. */
/** The kinds that are plain text: a Word document doesn't import into them (TP-F16). */
const PLAIN_KINDS: readonly MessageTemplateKind[] = ['SMS', 'TASK'];
const IMPORT_ERRORS: Record<string, string> = {
  ...TEMPLATE_ERRORS,
  FILE_TYPE_NOT_ALLOWED: 'Choose a Word document (.docx).',
  FILE_EMPTY: 'That file is empty.',
  FILE_TOO_LARGE: 'That file is too large: at most 10 MB.',
  UPLOAD_MISMATCH: 'The file changed while it was uploading. Try again.',
  UPLOAD_EXPIRED: 'The upload took too long. Try again.',
};

/**
 * Import Template: pasted HTML or text, or a Word document (TP-F16: formatted kinds only, up to
 * 10 MB; the API converts it, drops its images, cleans it and never keeps the file). Always a
 * private draft (Draft, Only me, automations off).
 */
export function ImportDialog({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (name: string, removed: number) => void;
}) {
  const [kind, setKind] = useState<MessageTemplateKind>('EMAIL');
  const [name, setName] = useState('');
  const [format, setFormat] = useState<'HTML' | 'TEXT' | 'DOCX'>('HTML');
  const [content, setContent] = useState('');
  const [file, setFile] = useState<File>();
  const [problem, setProblem] = useState<string>();
  const plain = PLAIN_KINDS.includes(kind);
  const docx = format === 'DOCX' && !plain;
  const send = useApiMutation(
    async () => {
      if (!docx)
        return api.templates.importTemplate({
          kind,
          name: name.trim(),
          format: format === 'DOCX' ? 'TEXT' : format,
          content,
        });
      if (!file) throw new Error('Choose a Word document');
      return uploadFile(file, {
        maxBytes: TEMPLATE_IMPORT_MAX_BYTES,
        start: (facts) => api.templates.startImport({ ...facts, contentType: TEMPLATE_DOCX_TYPE }),
        finish: (uploadToken) =>
          api.templates.importTemplate({ kind, name: name.trim(), format: 'DOCX', uploadToken }),
      });
    },
    { invalidate: [...TEMPLATES_KEY] },
  );
  const ready = !!name.trim() && (docx ? !!file : !!content.trim());
  return (
    <Modal
      open
      title="Import Template"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!ready || send.isPending}
            onClick={() =>
              send.mutate(undefined, { onSuccess: (r) => onDone(r.template.name, r.removed) })
            }
          >
            {send.isPending && docx ? 'Importing…' : 'Import'}
          </Button>
        </>
      }
    >
      <DialogLead area="import">
        Paste your own HTML or text, or choose a Word document. It becomes a private draft you can
        edit.
      </DialogLead>
      <div className="flex flex-col gap-3" data-testid="import-form">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label="Kind"
            value={kind}
            onChange={(e) => {
              const next = e.target.value as MessageTemplateKind;
              setKind(next);
              if (PLAIN_KINDS.includes(next) && format === 'DOCX') setFormat('TEXT');
            }}
            options={KINDS.map((k) => ({ value: k.kind, label: k.noun }))}
          />
          <Select
            label="Format"
            value={format}
            onChange={(e) => setFormat(e.target.value as 'HTML' | 'TEXT' | 'DOCX')}
            options={[
              { value: 'HTML', label: 'HTML' },
              { value: 'TEXT', label: 'Plain text' },
              ...(plain ? [] : [{ value: 'DOCX', label: 'Word document (.docx)' }]),
            ]}
          />
        </div>
        <Input
          label="Template name"
          value={name}
          maxLength={200}
          onChange={(e) => setName(e.target.value)}
        />
        {docx ? (
          <div className="flex flex-col gap-1" data-testid="import-docx">
            <FileDropzone
              label="Word document"
              accept={[TEMPLATE_DOCX_TYPE, '.docx']}
              maxBytes={TEMPLATE_IMPORT_MAX_BYTES}
              title="Drag & drop a Word document here or click to choose"
              hints={[
                'A .docx file up to 10 MB. Its text and formatting are kept; images are left out.',
                'Unsafe parts are removed, and the file itself is not kept.',
              ]}
              onFiles={(files) => {
                setProblem(undefined);
                setFile(files[0]);
              }}
              onReject={() => setProblem('Choose one Word document (.docx) up to 10 MB.')}
            />
            {file ? (
              <p className="text-sm text-text" data-testid="import-file">
                {file.name}
              </p>
            ) : null}
            {problem ? (
              <p role="alert" className="text-sm text-danger">
                {problem}
              </p>
            ) : null}
          </div>
        ) : (
          <Textarea
            label="Content"
            value={content}
            rows={8}
            maxLength={TEMPLATE_IMPORT_MAX_CHARS}
            onChange={(e) => setContent(e.target.value)}
          />
        )}
        {/* R3-R11: import's own limits, apart from an attachment's. */}
        <p className="text-sm text-muted" data-testid="import-limits">
          Import limits: a Word document up to 10 MB, or up to 200,000 characters of pasted HTML or
          text. The template it makes holds up to 50,000 characters. Attachments are separate: up to
          10 files of up to 10 MB each, added in the editor.
        </p>
        {send.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(send.error, IMPORT_ERRORS)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

/** Merge Fields: the groups, with the firm's own custom fields. */
export function MergeFieldsDialog({ onClose }: { onClose: () => void }) {
  const list = useApiQuery([...TEMPLATES_KEY, 'merge-fields'], () => api.templates.mergeFields());
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<MergeField | 'new'>();
  const [key, setKey] = useState('');
  const [label, setLabel] = useState('');
  const [fallback, setFallback] = useState('');
  const [error, setError] = useState<string>();
  const options = { invalidate: [...TEMPLATES_KEY] };
  const save = useApiMutation(
    () =>
      editing && editing !== 'new' && editing.customId
        ? api.templates.updateMergeField(editing.customId, {
            key: editing.key,
            label: label.trim(),
            ...(fallback.trim() ? { fallback: fallback.trim() } : {}),
          })
        : api.templates.createMergeField({
            key: key.trim(),
            label: label.trim(),
            ...(fallback.trim() ? { fallback: fallback.trim() } : {}),
          }),
    options,
  );
  const drop = useApiMutation((id: string) => api.templates.deleteMergeField(id), options);
  const rows = (list.data ?? []).filter(
    (f) =>
      !search.trim() || `${f.key} ${f.label}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const groups = [...new Set(rows.map((r) => r.group))];
  return (
    <Modal
      open
      title="Merge Fields"
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <DialogLead area="mergeFields">
        Dynamic fields like [Client First Name] are filled in when a template is used.
      </DialogLead>
      <div className="flex flex-col gap-3" data-testid="merge-fields-dialog">
        <Input
          label="Search merge fields"
          hideLabel
          placeholder="Search merge fields…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="max-h-72 overflow-auto rounded-lg border border-divider">
          {groups.length === 0 ? (
            <p className={quiet}>
              {list.isPending
                ? 'Loading…'
                : list.isError
                  ? 'Merge fields are not available right now.'
                  : 'No merge fields match.'}
            </p>
          ) : (
            groups.map((g) => (
              <section key={g}>
                <h3 className="bg-table-head px-3 py-1.5 text-xs font-semibold text-heading uppercase">
                  {GROUP_LABEL[g]}
                </h3>
                <ul>
                  {rows
                    .filter((r) => r.group === g)
                    .map((f) => (
                      <li
                        key={f.token}
                        className="flex items-center justify-between gap-2 border-t border-divider px-3 py-1.5 text-sm"
                      >
                        <span className="min-w-0">
                          <span className="block font-semibold text-heading">{f.token}</span>
                          <span className="text-xs text-muted">
                            {f.label} · e.g. {f.example}
                          </span>
                        </span>
                        {f.customId ? (
                          <span className="flex shrink-0 gap-1">
                            <button
                              type="button"
                              aria-label={`Edit ${f.token}`}
                              className="inline-flex size-8 items-center justify-center rounded-lg text-heading hover:bg-canvas"
                              onClick={() => {
                                setEditing(f);
                                setLabel(f.label);
                                setFallback(f.fallback ?? '');
                              }}
                            >
                              <PencilSimple aria-hidden weight="fill" className="size-4" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete ${f.token}`}
                              className="inline-flex size-8 items-center justify-center rounded-lg text-danger hover:bg-canvas"
                              onClick={() =>
                                drop.mutate(f.customId as string, {
                                  onError: (e) => setError(errorMessage(e, TEMPLATE_ERRORS)),
                                })
                              }
                            >
                              <Trash aria-hidden weight="fill" className="size-4" />
                            </button>
                          </span>
                        ) : null}
                      </li>
                    ))}
                </ul>
              </section>
            ))
          )}
        </div>
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        {editing ? (
          <form
            className="flex flex-col gap-2 rounded-lg bg-canvas p-3"
            onSubmit={(e) => {
              e.preventDefault();
              setError(undefined);
              save.mutate(undefined, {
                onSuccess: () => {
                  setEditing(undefined);
                  setKey('');
                  setLabel('');
                  setFallback('');
                },
                onError: (err) => setError(errorMessage(err, TEMPLATE_ERRORS)),
              });
            }}
          >
            <h3 className="text-sm font-semibold text-heading">
              {editing === 'new' ? 'New custom field' : 'Edit custom field'}
            </h3>
            {editing === 'new' ? (
              <Input
                label="Field name (letters, digits, single spaces)"
                value={key}
                maxLength={40}
                onChange={(e) => setKey(e.target.value)}
              />
            ) : null}
            <Input
              label="Label"
              value={label}
              maxLength={100}
              onChange={(e) => setLabel(e.target.value)}
            />
            <Input
              label="Fallback text (when a client has no value)"
              value={fallback}
              maxLength={200}
              onChange={(e) => setFallback(e.target.value)}
            />
            <div className="flex gap-2">
              <Button
                type="submit"
                disabled={!label.trim() || (editing === 'new' && !key.trim()) || save.isPending}
              >
                Save Field
              </Button>
              <Button variant="secondary" onClick={() => setEditing(undefined)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            className="w-fit text-sm font-medium text-link"
            onClick={() => {
              setEditing('new');
              setKey('');
              setLabel('');
              setFallback('');
            }}
          >
            + Add a custom field
          </button>
        )}
      </div>
    </Modal>
  );
}

/** Branding & Letterhead: the footer, disclaimer and signature added to client messages. */
export function BrandingDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const q = useApiQuery([...TEMPLATES_KEY, 'branding'], () => api.templates.branding());
  if (!q.data) {
    return (
      <Modal
        open
        title="Branding & Letterhead"
        onClose={onClose}
        footer={
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        }
      >
        <p className={quiet}>{q.isError ? 'Branding is not available right now.' : 'Loading…'}</p>
      </Modal>
    );
  }
  return <BrandingForm initial={q.data} onClose={onClose} onDone={onDone} />;
}
function BrandingForm({
  initial,
  onClose,
  onDone,
}: {
  initial: {
    footerText: string | null;
    disclaimer: string | null;
    signatureText: string | null;
    letterheadEnabled: boolean;
    businessName: string | null;
    logoUrl: string | null;
  };
  onClose: () => void;
  onDone: () => void;
}) {
  const [f, setF] = useState({
    footer: initial.footerText ?? '',
    disclaimer: initial.disclaimer ?? '',
    signature: initial.signatureText ?? '',
    letterhead: initial.letterheadEnabled,
  });
  const save = useApiMutation(
    () =>
      api.templates.saveBranding({
        footerText: f.footer.trim() || null,
        disclaimer: f.disclaimer.trim() || null,
        signatureText: f.signature.trim() || null,
        letterheadEnabled: f.letterhead,
      }),
    { invalidate: [...TEMPLATES_KEY] },
  );
  return (
    <Modal
      open
      title="Branding & Letterhead"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={save.isPending}
            onClick={() => save.mutate(undefined, { onSuccess: onDone })}
          >
            Save Branding
          </Button>
        </>
      }
    >
      <DialogLead area="branding">Your logo and business name come from Settings.</DialogLead>
      <div className="flex flex-col gap-3" data-testid="branding-form">
        <p className="text-sm text-text">
          Business name:{' '}
          <span className="font-semibold text-heading">{initial.businessName ?? 'Not set'}</span> ·
          Logo: {initial.logoUrl ? 'set' : 'not set'}
        </p>
        <Textarea
          label="Footer text"
          hint="Added once to emails sent from a template, and to letters and notices."
          value={f.footer}
          rows={2}
          maxLength={1000}
          onChange={(e) => setF({ ...f, footer: e.target.value })}
        />
        <Textarea
          label="Disclaimer"
          hint="Added once to emails sent from a template, and to letters and notices."
          value={f.disclaimer}
          rows={2}
          maxLength={2000}
          onChange={(e) => setF({ ...f, disclaimer: e.target.value })}
        />
        <Textarea
          label="Signature"
          hint="On letters and notices only. Emails keep the sender’s own My Signature."
          value={f.signature}
          rows={2}
          maxLength={1000}
          onChange={(e) => setF({ ...f, signature: e.target.value })}
        />
        <Checkbox
          label="Use the letterhead on letters and notices"
          checked={f.letterhead}
          onChange={(e) => setF({ ...f, letterhead: e.target.checked })}
        />
        {save.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(save.error, TEMPLATE_ERRORS)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

/** Template Categories: rename, reorder, merge and archive, one kind at a time. */
export function CategoriesDialog({
  initialKind = 'EMAIL',
  onClose,
}: {
  initialKind?: MessageTemplateKind;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<MessageTemplateKind>(initialKind);
  const list = useApiQuery([...TEMPLATES_KEY, 'categories', kind, 'all'], () =>
    api.templates.categories({ kind, includeArchived: true }),
  );
  const [name, setName] = useState('');
  const [rename, setRename] = useState<{ id: string; name: string }>();
  const [mergeFrom, setMergeFrom] = useState<string>();
  const [into, setInto] = useState('');
  const [error, setError] = useState<string>();
  const options = { invalidate: [...TEMPLATES_KEY] };
  const fail = (e: unknown) => setError(errorMessage(e, TEMPLATE_ERRORS));
  const create = useApiMutation(
    () => api.templates.createCategory({ kind, name: name.trim() }),
    options,
  );
  const update = useApiMutation(
    (v: { id: string; name: string }) => api.templates.updateCategory(v.id, { name: v.name }),
    options,
  );
  const reorder = useApiMutation(
    (ids: string[]) => api.templates.reorderCategories({ kind, ids }),
    options,
  );
  const merge = useApiMutation(
    (v: { id: string; into: string }) => api.templates.mergeCategory(v.id, { intoId: v.into }),
    options,
  );
  const archive = useApiMutation((id: string) => api.templates.archiveCategory(id), options);
  const restore = useApiMutation((id: string) => api.templates.restoreCategory(id), options);
  const rows = list.data ?? [];
  const live = rows.filter((c) => !c.archivedAt);
  const move = (index: number, d: number) => {
    const ids = live.map((c) => c.id);
    const j = index + d;
    if (j < 0 || j >= ids.length) return;
    [ids[index], ids[j]] = [ids[j]!, ids[index]!];
    reorder.mutate(ids, { onError: fail });
  };
  return (
    <Modal
      open
      title="Template Categories"
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <DialogLead area="categoryTools">
        Organize templates into categories for easy access.
      </DialogLead>
      <div className="flex flex-col gap-3" data-testid="categories-dialog">
        <Select
          label="Kind of template"
          value={kind}
          onChange={(e) => setKind(e.target.value as MessageTemplateKind)}
          options={KINDS.map((k) => ({ value: k.kind, label: k.noun }))}
        />
        {rows.length === 0 ? (
          <p className={quiet}>
            {list.isPending
              ? 'Loading…'
              : list.isError
                ? 'Categories are not available right now.'
                : `No ${kindOf(kind).noun} categories yet.`}
          </p>
        ) : (
          <ul className="rounded-lg border border-divider">
            {rows.map((c) => (
              <li
                key={c.id}
                className="flex flex-wrap items-center gap-2 border-t border-divider px-3 py-2 text-sm first:border-t-0"
              >
                {rename?.id === c.id ? (
                  <form
                    className="flex min-w-0 flex-1 items-end gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      update.mutate(
                        { id: c.id, name: rename.name.trim() },
                        { onSuccess: () => setRename(undefined), onError: fail },
                      );
                    }}
                  >
                    <Input
                      label="Category name"
                      hideLabel
                      value={rename.name}
                      maxLength={100}
                      onChange={(e) => setRename({ id: c.id, name: e.target.value })}
                    />
                    <Button type="submit">Save</Button>
                  </form>
                ) : (
                  <span
                    className={`min-w-0 flex-1 ${c.archivedAt ? 'text-muted line-through' : 'font-medium text-heading'}`}
                  >
                    {c.name} <span className="text-xs text-muted">({c.templateCount})</span>
                  </span>
                )}
                {!c.archivedAt ? (
                  <span className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Move ${c.name} up`}
                      onClick={() => move(live.indexOf(c), -1)}
                      className="inline-flex size-8 items-center justify-center rounded-lg hover:bg-canvas"
                    >
                      <ArrowUp aria-hidden weight="bold" className="size-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${c.name} down`}
                      onClick={() => move(live.indexOf(c), 1)}
                      className="inline-flex size-8 items-center justify-center rounded-lg hover:bg-canvas"
                    >
                      <ArrowDown aria-hidden weight="bold" className="size-4" />
                    </button>
                    <button
                      type="button"
                      className="px-2 text-sm font-medium text-link"
                      onClick={() => setRename({ id: c.id, name: c.name })}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      className="px-2 text-sm font-medium text-link"
                      onClick={() => {
                        setMergeFrom(c.id);
                        setInto('');
                      }}
                    >
                      Merge
                    </button>
                    <button
                      type="button"
                      className="px-2 text-sm font-medium text-danger"
                      onClick={() => archive.mutate(c.id, { onError: fail })}
                    >
                      Archive
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="px-2 text-sm font-medium text-link"
                    onClick={() => restore.mutate(c.id, { onError: fail })}
                  >
                    Restore
                  </button>
                )}
                {mergeFrom === c.id ? (
                  <div className="flex w-full items-end gap-2">
                    <Select
                      label={`Merge ${c.name} into`}
                      value={into}
                      onChange={(e) => setInto(e.target.value)}
                      options={[
                        { value: '', label: 'Choose a category' },
                        ...live
                          .filter((x) => x.id !== c.id)
                          .map((x) => ({ value: x.id, label: x.name })),
                      ]}
                    />
                    <Button
                      disabled={!into}
                      onClick={() =>
                        merge.mutate(
                          { id: c.id, into },
                          { onSuccess: () => setMergeFrom(undefined), onError: fail },
                        )
                      }
                    >
                      Merge
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            setError(undefined);
            create.mutate(undefined, { onSuccess: () => setName(''), onError: fail });
          }}
        >
          <Input
            label="New category"
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
          />
          <Button type="submit" disabled={!name.trim() || create.isPending}>
            Add Category
          </Button>
        </form>
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
