'use client';

import {
  type BookkeepingFrequency,
  type LinkedTemplateKind,
  type MessageTemplateDetail,
  type MessageTemplateKind,
  type TemplateStructure,
} from '@firmivra/types';
import { Button, Input, Select, Textarea } from '@firmivra/ui';
import { Plus, Trash } from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { requestListBody, SETUP_ROUTE } from './request-list-lines';
import { TemplateHelp } from './template-help';
import { TEMPLATES_KEY, card, quiet } from './templates-shared';

// TP-F08: the real structure of a structured kind, edited in the template (R1's columns). Task,
// Document Request and Intake stand for their module's own template; Tax Workflow and Bookkeeping
// keep theirs here. Lines are one step each; blank lines are dropped.

const LINKED: Partial<Record<MessageTemplateKind, LinkedTemplateKind>> = {
  TASK: 'TASK',
  DOCUMENT_REQUEST: 'DOCUMENT_REQUEST',
  INTAKE_ORGANIZER: 'INTAKE_ORGANIZER',
};
const NOUNS: Record<LinkedTemplateKind, string> = {
  TASK: 'Task template',
  DOCUMENT_REQUEST: 'Requested documents',
  INTAKE_ORGANIZER: 'Intake and organizer',
};
const FREQUENCIES: { value: BookkeepingFrequency; label: string }[] = [
  { value: 'MONTHLY', label: 'Monthly' },
  { value: 'QUARTERLY', label: 'Quarterly' },
  { value: 'YEARLY', label: 'Yearly' },
];

export type StructureDraft =
  | { type: 'esign'; id: string }
  | { type: 'link'; id: string }
  | { type: 'tax'; sections: { key: string; title: string; items: string }[] }
  | {
      type: 'books';
      documentRequests: { key: string; title: string; frequency: BookkeepingFrequency }[];
      closeChecklist: string;
      clientUpdates: string;
    };

/** Whether a kind has a structure to edit here. */
export const hasStructure = (kind: MessageTemplateKind) =>
  Boolean(LINKED[kind]) ||
  kind === 'ENGAGEMENT_AGREEMENT' ||
  kind === 'TAX_WORKFLOW' ||
  kind === 'BOOKKEEPING';

/** A row's key: its place when loaded (so an unchanged draft equals its baseline), else new. */
let added = 0;
const newKey = () => {
  added += 1;
  return `new-${added}`;
};

const lines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

/** The editor's draft of a template's structure (or an empty one of its kind). */
export function draftOf(
  kind: MessageTemplateKind,
  d?: Pick<MessageTemplateDetail, 'linkedTemplate' | 'structure'>,
): StructureDraft | null {
  if (kind === 'ENGAGEMENT_AGREEMENT') return { type: 'esign', id: '' };
  if (LINKED[kind]) return { type: 'link', id: d?.linkedTemplate?.id ?? '' };
  const s = d?.structure;
  if (kind === 'TAX_WORKFLOW') {
    const sections = s && 'sections' in s ? s.sections : [];
    return {
      type: 'tax',
      sections: sections.length
        ? sections.map((x, i) => ({ key: `s${i}`, title: x.title, items: x.items.join('\n') }))
        : [{ key: 's0', title: '', items: '' }],
    };
  }
  if (kind === 'BOOKKEEPING') {
    const b = s && 'closeChecklist' in s ? s : null;
    return {
      type: 'books',
      documentRequests: (b?.documentRequests ?? []).map((r, i) => ({ key: `r${i}`, ...r })),
      closeChecklist: (b?.closeChecklist ?? []).join('\n'),
      clientUpdates: (b?.clientUpdates ?? []).join('\n'),
    };
  }
  return null;
}

/** The module template a linked kind's draft stands for (null: none), or undefined for the others. */
export const linkTarget = (draft: StructureDraft | null): string | null | undefined =>
  draft?.type === 'link' ? draft.id || null : undefined;

/** What a create or update sends for the structure (null when empty); a link goes on its own. */
export function structurePayload(draft: StructureDraft | null): {
  structure?: TemplateStructure | null;
} {
  if (!draft || draft.type === 'link' || draft.type === 'esign') return {};
  if (draft.type === 'tax') {
    const sections = draft.sections
      .map((s) => ({ title: s.title.trim(), items: lines(s.items) }))
      .filter((s) => s.title && s.items.length);
    return { structure: sections.length ? { sections } : null };
  }
  const books = {
    documentRequests: draft.documentRequests
      .map((r) => ({ title: r.title.trim(), frequency: r.frequency }))
      .filter((r) => r.title),
    closeChecklist: lines(draft.closeChecklist),
    clientUpdates: lines(draft.clientUpdates),
  };
  const empty =
    !books.documentRequests.length && !books.closeChecklist.length && !books.clientUpdates.length;
  return { structure: empty ? null : books };
}

export function StructurePanel({
  kind,
  templateId,
  value,
  onChange,
  disabled,
}: {
  kind: MessageTemplateKind;
  /** The saved template (it may keep the module template it already stands for). */
  templateId?: string;
  value: StructureDraft;
  onChange: (next: StructureDraft) => void;
  disabled?: boolean;
}) {
  return (
    <section className={card} aria-label="Structure" data-testid="structure-panel">
      <h2 className="mb-1 flex items-center gap-2 font-display text-lg font-bold text-heading">
        Structure <TemplateHelp area="structure" />
      </h2>
      {kind === 'ENGAGEMENT_AGREEMENT' ? (
        templateId ? (
          <EsignLinkPanel templateId={templateId} disabled={disabled} />
        ) : (
          <p className="text-sm text-muted" data-testid="esign-link-save-first">
            Save this agreement first, then choose the Firm Sign template it opens.
          </p>
        )
      ) : value.type === 'link' && LINKED[kind] ? (
        <LinkedPicker
          kind={LINKED[kind]}
          templateId={templateId}
          value={value.id}
          onChange={(id) => onChange({ type: 'link', id })}
          disabled={disabled}
        />
      ) : value.type === 'tax' ? (
        <TaxSections value={value} onChange={onChange} disabled={disabled} />
      ) : value.type === 'books' ? (
        <BooksParts value={value} onChange={onChange} disabled={disabled} />
      ) : null}
    </section>
  );
}

/** R3-R02: link this agreement to one Firm Sign template and map its merge fields. */
function EsignLinkPanel({ templateId, disabled }: { templateId: string; disabled?: boolean }) {
  const links = useApiQuery([...TEMPLATES_KEY, 'esign-links'], () => api.templateLinks.esign());
  const esign = useApiQuery([...TEMPLATES_KEY, 'esign-options'], () => api.esign.templates.list());
  const current = links.data?.find((l) => l.templateId === templateId);
  const [esignTemplateId, setEsignTemplateId] = useState('');
  const [mapping, setMapping] = useState<{ source: string; target: string }[]>([]);
  const [error, setError] = useState('');

  const save = useApiMutation(
    (body: {
      templateId: string;
      esignTemplateId: string;
      fieldMapping: { source: string; target: string }[];
    }) => api.templateLinks.createEsign(body),
    { invalidate: [...TEMPLATES_KEY, 'esign-links'] },
  );
  const remove = useApiMutation((id: string) => api.templateLinks.removeEsign(id), {
    invalidate: [...TEMPLATES_KEY, 'esign-links'],
  });

  const chosen = esignTemplateId || current?.esignTemplateId || '';
  const rows = mapping.length ? mapping : (current?.fieldMapping ?? []);

  return (
    <div className="flex flex-col gap-3" data-testid="esign-link-panel">
      <p className="text-sm text-muted">
        Choose the Firm Sign template this agreement opens. Its fields are carried into a new
        signature draft; this agreement stays unchanged.
      </p>
      <Select
        label="Firm Sign template"
        value={chosen}
        disabled={disabled || !esign.data}
        onChange={(e) => setEsignTemplateId(e.target.value)}
        options={[
          { value: '', label: esign.data ? 'Choose…' : 'Loading…' },
          ...(esign.data?.items ?? []).map((t) => ({ value: t.id, label: t.name })),
        ]}
      />
      <div className="flex flex-col gap-2">
        <span className="text-sm font-semibold text-heading">Field mapping</span>
        {rows.map((m, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <Input
              label={`Mapping source ${i + 1}`}
              value={m.source}
              disabled={disabled}
              onChange={(e) =>
                setMapping(rows.map((r, j) => (j === i ? { ...r, source: e.target.value } : r)))
              }
            />
            <span className="text-muted">→</span>
            <Input
              label={`Mapping target ${i + 1}`}
              value={m.target}
              disabled={disabled}
              onChange={(e) =>
                setMapping(rows.map((r, j) => (j === i ? { ...r, target: e.target.value } : r)))
              }
            />
            <Button
              type="button"
              className={quiet}
              aria-label={`Remove mapping ${i + 1}`}
              disabled={disabled}
              onClick={() => setMapping(rows.filter((_, j) => j !== i))}
            >
              <Trash aria-hidden />
            </Button>
          </div>
        ))}
        <Button
          type="button"
          className={quiet}
          disabled={disabled}
          onClick={() => setMapping([...rows, { source: '', target: '' }])}
        >
          <Plus aria-hidden /> Add mapping
        </Button>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={disabled || !chosen || save.isPending}
          onClick={() => {
            setError('');
            save.mutate(
              {
                templateId,
                esignTemplateId: chosen,
                fieldMapping: rows.filter((m) => m.source.trim() && m.target.trim()),
              },
              { onError: (e) => setError(e.message) },
            );
          }}
        >
          Save Firm Sign link
        </Button>
        {current ? (
          <Button
            type="button"
            className={quiet}
            disabled={disabled || remove.isPending}
            onClick={() => remove.mutate(current.id)}
          >
            Remove link
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function LinkedPicker({
  kind,
  templateId,
  value,
  onChange,
  disabled,
}: {
  kind: LinkedTemplateKind;
  templateId?: string;
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const options = useApiQuery([...TEMPLATES_KEY, 'structure-options', kind], () =>
    api.templates.structureOptions({ kind }),
  );
  // One library template stands for each module template: the others' are not offered.
  const free = (options.data?.items ?? []).filter(
    (o) => !o.usedByTemplateId || o.usedByTemplateId === templateId,
  );
  const chosen = free.find((o) => o.id === value);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        This template stands for one of your firm&apos;s{' '}
        {kind === 'TASK'
          ? 'task templates: its checklist, due date and assignee rule'
          : kind === 'DOCUMENT_REQUEST'
            ? 'request lists: the documents it asks for'
            : 'intake templates: the organizer the client completes'}
        .
      </p>
      <Select
        label={NOUNS[kind]}
        value={value}
        disabled={disabled || !options.data}
        onChange={(e) => onChange(e.target.value)}
        options={[
          { value: '', label: options.data ? 'Choose…' : 'Loading…' },
          ...free.map((o) => ({ value: o.id, label: o.name })),
        ]}
      />
      {options.isError ? <p className={quiet}>The list is not available right now.</p> : null}
      {options.data && free.length === 0 && kind !== 'DOCUMENT_REQUEST' ? (
        <p className={quiet} data-testid="structure-setup">
          There is nothing to choose yet.{' '}
          <Link className="text-link underline" href={SETUP_ROUTE[kind].href}>
            {SETUP_ROUTE[kind].label}
          </Link>
          , then come back to choose it here.
        </p>
      ) : null}
      {/* R3-R06: request lists have no page of their own, so one is set up right here. */}
      {kind === 'DOCUMENT_REQUEST' && options.data && !disabled ? (
        <RequestListSetup
          open={free.length === 0}
          onCreated={(id) => {
            void options.refetch().then(() => onChange(id));
          }}
        />
      ) : null}
      {chosen ? (
        <ol className="list-decimal pl-5 text-sm text-text" data-testid="structure-steps">
          {chosen.steps.map((step, i) => (
            <li key={`${i}-${step}`}>{step}</li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

/**
 * R3-R06: a new firm request list, made here because Documents has no page for one. It is the
 * same list Create Document Request offers (owner FIRM), so the request it sends asks for these.
 */
function RequestListSetup({
  open: startOpen,
  onCreated,
}: {
  open: boolean;
  onCreated: (id: string) => void;
}) {
  const [open, setOpen] = useState(startOpen);
  const [name, setName] = useState('');
  const [lines, setLines] = useState('');
  const body = requestListBody(name, lines);
  const create = useApiMutation(() => api.documentLibrary.createTemplate(body!), {
    invalidate: ['document-request-templates'],
    onSuccess: (list) => {
      setOpen(false);
      setName('');
      setLines('');
      onCreated(list.id);
    },
  });
  if (!open) {
    return (
      <Button
        variant="secondary"
        className="self-start"
        onClick={() => setOpen(true)}
        data-testid="request-list-new"
      >
        <Plus aria-hidden className="size-4" /> New request list
      </Button>
    );
  }
  return (
    <div className={`${card} flex flex-col gap-3`} data-testid="request-list-setup">
      <p className="text-sm text-text">
        Your firm has no request list for this yet. Make one here: it is also offered on Create
        Document Request.
      </p>
      <Input
        label="Request list name"
        value={name}
        maxLength={100}
        onChange={(e) => setName(e.target.value)}
      />
      <Textarea
        label="Documents to request, one per line"
        hint='End a line with "(optional)" when the client may skip it.'
        rows={5}
        value={lines}
        onChange={(e) => setLines(e.target.value)}
      />
      {create.error ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(create.error)}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!body || create.isPending} onClick={() => create.mutate(undefined)}>
          {create.isPending ? 'Saving…' : 'Save request list'}
        </Button>
        {!startOpen ? (
          <Button variant="secondary" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function TaxSections({
  value,
  onChange,
  disabled,
}: {
  value: Extract<StructureDraft, { type: 'tax' }>;
  onChange: (next: StructureDraft) => void;
  disabled?: boolean;
}) {
  const setSection = (i: number, patch: Partial<{ title: string; items: string }>) =>
    onChange({
      ...value,
      sections: value.sections.map((s, j) => (j === i ? { ...s, ...patch } : s)),
    });
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        The checklist by section, for the return or service type. One step per line.
      </p>
      {value.sections.map((s, i) => (
        <div
          key={s.key}
          className="flex flex-col gap-2 rounded-lg border border-divider p-3"
          data-testid="tax-section"
        >
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Input
                label={`Section ${i + 1}`}
                value={s.title}
                disabled={disabled}
                maxLength={120}
                onChange={(e) => setSection(i, { title: e.target.value })}
              />
            </div>
            {value.sections.length > 1 ? (
              <button
                type="button"
                aria-label={`Remove section ${i + 1}`}
                disabled={disabled}
                onClick={() =>
                  onChange({ ...value, sections: value.sections.filter((_, j) => j !== i) })
                }
                className="mb-1 flex size-9 items-center justify-center rounded-control text-danger hover:bg-danger-soft"
              >
                <Trash aria-hidden weight="bold" className="size-4" />
              </button>
            ) : null}
          </div>
          <Textarea
            label={`Steps of section ${i + 1}`}
            value={s.items}
            disabled={disabled}
            rows={4}
            onChange={(e) => setSection(i, { items: e.target.value })}
          />
        </div>
      ))}
      {value.sections.length < 20 ? (
        <Button
          variant="secondary"
          disabled={disabled}
          onClick={() =>
            onChange({
              ...value,
              sections: [...value.sections, { key: newKey(), title: '', items: '' }],
            })
          }
        >
          <Plus aria-hidden weight="bold" className="size-4" /> Add Section
        </Button>
      ) : null}
    </div>
  );
}

function BooksParts({
  value,
  onChange,
  disabled,
}: {
  value: Extract<StructureDraft, { type: 'books' }>;
  onChange: (next: StructureDraft) => void;
  disabled?: boolean;
}) {
  const setRequest = (
    i: number,
    patch: Partial<{ title: string; frequency: BookkeepingFrequency }>,
  ) =>
    onChange({
      ...value,
      documentRequests: value.documentRequests.map((r, j) => (j === i ? { ...r, ...patch } : r)),
    });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2" data-testid="books-requests">
        <h3 className="text-sm font-semibold text-heading">Recurring document requests</h3>
        {value.documentRequests.map((r, i) => (
          <div key={r.key} className="grid items-end gap-2 sm:grid-cols-[1fr_10rem_auto]">
            <Input
              label={`Document ${i + 1}`}
              value={r.title}
              disabled={disabled}
              maxLength={120}
              onChange={(e) => setRequest(i, { title: e.target.value })}
            />
            <Select
              label="How often"
              value={r.frequency}
              disabled={disabled}
              onChange={(e) => setRequest(i, { frequency: e.target.value as BookkeepingFrequency })}
              options={FREQUENCIES}
            />
            <button
              type="button"
              aria-label={`Remove document ${i + 1}`}
              disabled={disabled}
              onClick={() =>
                onChange({
                  ...value,
                  documentRequests: value.documentRequests.filter((_, j) => j !== i),
                })
              }
              className="mb-1 flex size-9 items-center justify-center rounded-control text-danger hover:bg-danger-soft"
            >
              <Trash aria-hidden weight="bold" className="size-4" />
            </button>
          </div>
        ))}
        {value.documentRequests.length < 30 ? (
          <Button
            variant="secondary"
            disabled={disabled}
            onClick={() =>
              onChange({
                ...value,
                documentRequests: [
                  ...value.documentRequests,
                  { key: newKey(), title: '', frequency: 'MONTHLY' },
                ],
              })
            }
          >
            <Plus aria-hidden weight="bold" className="size-4" /> Add Document
          </Button>
        ) : null}
      </div>
      <Textarea
        label="Close checklist (one step per line)"
        value={value.closeChecklist}
        disabled={disabled}
        rows={4}
        onChange={(e) => onChange({ ...value, closeChecklist: e.target.value })}
      />
      <Textarea
        label="Client updates (one per line)"
        value={value.clientUpdates}
        disabled={disabled}
        rows={3}
        onChange={(e) => onChange({ ...value, clientUpdates: e.target.value })}
      />
    </div>
  );
}

const STRUCTURED: readonly MessageTemplateKind[] = [
  'TASK',
  'DOCUMENT_REQUEST',
  'INTAKE_ORGANIZER',
  'TAX_WORKFLOW',
  'BOOKKEEPING',
];
const OFTEN: Record<BookkeepingFrequency, string> = {
  MONTHLY: 'monthly',
  QUARTERLY: 'quarterly',
  YEARLY: 'yearly',
};

/** One titled list of steps in the read-only structure. */
function StepList({ title, steps }: { title: string; steps: string[] }) {
  if (steps.length === 0) return null;
  return (
    <div>
      <h4 className="text-sm font-semibold text-heading">{title}</h4>
      <ol className="mt-1 list-decimal pl-5 text-sm text-text">
        {steps.map((s, n) => (
          <li key={`${n}-${s}`}>{s}</li>
        ))}
      </ol>
    </div>
  );
}

/**
 * TP-F08: the saved structure, read-only, in the Preview of a structured kind: what a Task,
 * Document Request or Intake template stands for with its steps, or a Tax Workflow's sections and
 * a Bookkeeping template's parts. Null for the other kinds.
 */
export function StructurePreview({
  templateId,
  kind,
}: {
  templateId: string;
  kind: MessageTemplateKind;
}) {
  const structured = STRUCTURED.includes(kind);
  const detail = useApiQuery([...TEMPLATES_KEY, 'detail', templateId], () =>
    api.templates.get(templateId),
  );
  if (!structured) return null;
  const d = detail.data;
  const s = d?.structure;
  return (
    <section
      aria-label="Saved structure"
      className="flex flex-col gap-3 rounded-lg border border-divider bg-surface p-3"
      data-testid="preview-structure"
    >
      <h3 className="text-sm font-semibold text-heading">Structure</h3>
      {!d ? (
        <p className={quiet}>
          {detail.isError ? 'The structure is not available right now.' : 'Loading…'}
        </p>
      ) : d.linkedTemplate ? (
        <StepList title={d.linkedTemplate.name} steps={d.linkedTemplate.steps} />
      ) : s && 'sections' in s ? (
        s.sections.map((x, n) => (
          <StepList key={`${n}-${x.title}`} title={x.title} steps={x.items} />
        ))
      ) : s ? (
        <>
          <StepList
            title="Recurring document requests"
            steps={s.documentRequests.map((r) => `${r.title} (${OFTEN[r.frequency]})`)}
          />
          <StepList title="Close checklist" steps={s.closeChecklist} />
          <StepList title="Client updates" steps={s.clientUpdates} />
        </>
      ) : (
        <p className={quiet}>No structure yet. Add it under Structure in the editor.</p>
      )}
    </section>
  );
}
