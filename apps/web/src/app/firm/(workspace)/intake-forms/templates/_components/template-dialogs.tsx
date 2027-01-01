'use client';

import {
  FORM_CATEGORY_LABELS,
  type FormCategory,
  type IntakeFormDetail,
  type IntakeFormListItem,
  QuestionType,
  type SaveIntakeFormRequest,
} from '@firmivra/types';
import { Button, Input, Modal, Select, Skeleton } from '@firmivra/ui';
import type { UseQueryResult } from '@tanstack/react-query';
import Link from 'next/link';
import { useId, useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation } from '../../../../../../lib/query';
import { LoadFailed, Quiet } from './template-look';
import {
  type ImportRow,
  SUPPORTED,
  TEMPLATE_CSV,
  TYPE_LABELS,
  readTemplateCsv,
  rowProblem,
  toSections,
} from './template-import';

/** A service a new template can be for, with the category its forms show under. */
export interface NewTemplateService {
  id: string;
  name: string;
  category: FormCategory;
}

/**
 * Create Template asks which service the template is for: every form belongs to one of the
 * firm's services (the API refuses a form without one). The services are the ones the library's
 * forms are for, so each has its built-in form; the open category's service is chosen when it is
 * the only one. Mounted only while open.
 */
export function CreateTemplateDialog({
  library,
  category,
  busy,
  onClose,
  onCreate,
  form = false,
}: {
  library: UseQueryResult<IntakeFormListItem[]>;
  category: FormCategory | null;
  busy: boolean;
  onClose: () => void;
  onCreate: (service: NewTemplateService) => void;
  /**
   * Intake Forms' own Create Intake Form (Review Two, 17c): a blank form, not a template, asks the
   * same question first.
   */
  form?: boolean;
}) {
  const noun = form ? 'form' : 'template';
  const action = form ? 'Create Intake Form' : 'Create Template';
  const services = [
    ...new Map(
      (library.data ?? [])
        .filter((form) => form.service && form.status !== 'RETIRED')
        .map((form) => [
          form.service!.id,
          { id: form.service!.id, name: form.service!.name, category: form.category },
        ]),
    ).values(),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const inCategory = services.filter((service) => service.category === category);
  const [id, setId] = useState(inCategory.length === 1 ? (inCategory[0]?.id ?? '') : '');
  const chosen = services.find((service) => service.id === id);
  return (
    <Modal
      open
      title={action}
      subtitle={`Choose the service this ${noun} is for. It starts as a blank draft.`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!chosen || busy} onClick={() => chosen && onCreate(chosen)}>
            {action}
          </Button>
        </>
      }
    >
      {library.isPending ? (
        <div aria-busy="true" className="flex flex-col gap-2">
          <span className="sr-only">Loading services…</span>
          <Skeleton className="w-1/3" />
          <Skeleton className="h-11!" />
        </div>
      ) : library.isError && !library.data ? (
        <LoadFailed error={library.error} onRetry={() => void library.refetch()} />
      ) : services.length === 0 ? (
        <Quiet>
          Your firm has no service with an intake form yet.{' '}
          <Link href="/services-pricing" className="font-medium text-link underline">
            Add one in Services &amp; Pricing
          </Link>
        </Quiet>
      ) : (
        <Select
          label="Service"
          value={id}
          onChange={(event) => setId(event.target.value)}
          options={[
            { value: '', label: 'Choose a service' },
            ...services.map((service) => ({
              value: service.id,
              label: `${service.name} (${FORM_CATEGORY_LABELS[service.category]})`,
            })),
          ]}
        />
      )}
    </Modal>
  );
}

/**
 * Intake Forms Review 3 (R2-24c "Import Template"): a CSV of questions (see template-import.ts)
 * becomes a draft template for a chosen service. The preview shows every row, lets a wrong type
 * be corrected, and says why a row is left out; saving makes a DRAFT only (never published or
 * sent) and opens it in the builder. Any other file type is refused with the reason.
 */
export function ImportTemplateDialog({
  open,
  library,
  onClose,
  onImported,
}: {
  open: boolean;
  library: UseQueryResult<IntakeFormListItem[]>;
  onClose: () => void;
  onImported: (form: IntakeFormDetail) => void;
}) {
  const services = [
    ...new Map(
      (library.data ?? [])
        .filter((form) => form.service && form.status !== 'RETIRED')
        .map((form) => [
          form.service!.id,
          { id: form.service!.id, name: form.service!.name, category: form.category },
        ]),
    ).values(),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const fileId = useId();
  const [serviceId, setServiceId] = useState('');
  const [name, setName] = useState('');
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [fileError, setFileError] = useState('');
  const [saveError, setSaveError] = useState('');
  const save = useApiMutation((body: SaveIntakeFormRequest) => api.intakeForms.createForm(body), {
    invalidate: ['intake-forms'],
  });
  const service = services.find((s) => s.id === serviceId);
  const ready = rows.filter((r) => !rowProblem(r));
  const built = toSections(rows);

  async function read(file: File) {
    setRows([]);
    setFileError('');
    setSaveError('');
    if (!/\.csv$/i.test(file.name)) {
      setFileError(
        `${file.name} can't be imported: use ${SUPPORTED}. PDF, Word and other files can't be read into questions; copy their questions into the CSV instead.`,
      );
      return;
    }
    const out = readTemplateCsv(await file.text());
    if (out.error) setFileError(out.error);
    setRows(out.rows);
    if (!name) setName(file.name.replace(/\.csv$/i, '').slice(0, 120));
  }

  function fix(line: number, type: string) {
    const picked = QuestionType.safeParse(type);
    setRows((all) =>
      all.map((r) => (r.line === line ? { ...r, type: picked.success ? picked.data : null } : r)),
    );
  }

  function submit() {
    if (!service || !name.trim() || built.error || built.sections.length === 0) return;
    setSaveError('');
    save.mutate(
      {
        name: name.trim().slice(0, 120),
        category: service.category,
        serviceId: service.id,
        isTemplate: true,
        startFrom: { kind: 'SCRATCH' },
        sections: built.sections,
      },
      { onSuccess: onImported, onError: (e) => setSaveError(errorMessage(e)) },
    );
  }

  const template = `data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE_CSV)}`;
  return (
    <Modal
      open={open}
      title="Import Template"
      subtitle="Turn a CSV of questions into a draft template. Nothing is published or sent."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={
              !service || !name.trim() || ready.length === 0 || !!built.error || save.isPending
            }
            onClick={submit}
            data-testid="import-save"
          >
            Save as draft template
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm" data-testid="import-template">
        <p className="text-text">
          Supported: {SUPPORTED}, with the columns Section, Question and Type, and optionally
          Required (yes/no), Options (choices separated by |) and Help.{' '}
          <a
            className="font-medium text-link underline"
            href={template}
            download="template-import-sample.csv"
          >
            Download a sample
          </a>
        </p>
        <Select
          label="Service"
          value={serviceId}
          onChange={(e) => setServiceId(e.target.value)}
          options={[
            { value: '', label: 'Choose the service' },
            ...services.map((s) => ({
              value: s.id,
              label: `${s.name} (${FORM_CATEGORY_LABELS[s.category]})`,
            })),
          ]}
        />
        <Input
          label="Template name"
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
        />
        <label htmlFor={fileId} className="flex flex-col gap-1 font-medium text-heading">
          File
          <input
            id={fileId}
            type="file"
            accept=".csv,text/csv"
            data-testid="import-file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void read(file);
              e.target.value = '';
            }}
          />
        </label>
        {fileError ? (
          <p role="alert" className="text-danger" data-testid="import-file-error">
            {fileError}
          </p>
        ) : null}
        {rows.length ? (
          <div className="flex flex-col gap-2" data-testid="import-preview">
            <p className="text-heading">
              {ready.length} of {rows.length} questions ready
              {rows.length > ready.length ? '; fix the others below, or they are left out.' : '.'}
            </p>
            <ul className="max-h-72 overflow-auto rounded-lg border border-divider">
              {rows.map((r) => {
                const problem = rowProblem(r);
                return (
                  <li
                    key={r.line}
                    className="flex flex-col gap-1 border-b border-divider px-3 py-2 last:border-b-0"
                  >
                    <span className="font-medium text-heading">
                      Row {r.line}: {r.section || '(no section)'} › {r.label || '(no question)'}
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label={`Type for row ${r.line}`}
                        className="rounded border border-divider bg-surface px-2 py-1 text-sm"
                        value={r.type ?? ''}
                        onChange={(e) => fix(r.line, e.target.value)}
                      >
                        <option value="">Choose a type</option>
                        {Object.entries(TYPE_LABELS).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                      {r.required ? <span className="text-muted">Required</span> : null}
                      {r.options.length ? (
                        <span className="text-muted">{r.options.length} choices</span>
                      ) : null}
                    </span>
                    <span className={problem ? 'text-danger' : 'text-success'}>
                      {problem ?? 'Ready'}
                    </span>
                  </li>
                );
              })}
            </ul>
            {built.error ? (
              <p role="alert" className="text-danger">
                {built.error}
              </p>
            ) : null}
          </div>
        ) : null}
        {saveError ? (
          <p role="alert" className="text-danger">
            {saveError}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

/** Archive asks first: the template leaves the library, past forms and answers stay. */
export function ArchiveTemplateDialog({
  template,
  busy,
  onClose,
  onConfirm,
}: {
  template: IntakeFormListItem | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: (template: IntakeFormListItem) => void;
}) {
  return (
    <Modal
      open={template !== null}
      title="Archive template?"
      subtitle={template?.name}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !template} onClick={() => template && onConfirm(template)}>
            Archive Template
          </Button>
        </>
      }
    >
      <p className="text-sm text-text">
        The template leaves the library and can no longer be sent. Forms already sent with it, and
        their answers, stay as they are.
      </p>
    </Modal>
  );
}

/**
 * Quick Actions' Preview Template and Duplicate Template need a template: this asks for one,
 * from the whole library (not the filtered grid). Mounted only while open.
 */
export function ChooseTemplateDialog({
  mode,
  library,
  busy,
  onClose,
  onChoose,
}: {
  mode: 'preview' | 'duplicate';
  library: UseQueryResult<IntakeFormListItem[]>;
  busy: boolean;
  onClose: () => void;
  onChoose: (template: IntakeFormListItem) => void;
}) {
  const [id, setId] = useState('');
  const templates = (library.data ?? [])
    .filter((template) => template.status !== 'RETIRED')
    .sort((a, b) => a.name.localeCompare(b.name));
  const chosen = templates.find((template) => template.id === id);
  const verb = mode === 'preview' ? 'Preview' : 'Duplicate';
  return (
    <Modal
      open
      title={`${verb} Template`}
      subtitle="Choose the template first."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!chosen || busy} onClick={() => chosen && onChoose(chosen)}>
            {verb}
          </Button>
        </>
      }
    >
      {library.isPending ? (
        <div aria-busy="true" className="flex flex-col gap-2">
          <span className="sr-only">Loading templates…</span>
          <Skeleton className="w-1/3" />
          <Skeleton className="h-11!" />
        </div>
      ) : library.isError && !library.data ? (
        <LoadFailed error={library.error} onRetry={() => void library.refetch()} />
      ) : templates.length === 0 ? (
        <Quiet>No templates yet.</Quiet>
      ) : (
        <Select
          label="Template"
          value={id}
          onChange={(event) => setId(event.target.value)}
          options={[
            { value: '', label: 'Choose a template' },
            ...templates.map((template) => ({ value: template.id, label: template.name })),
          ]}
        />
      )}
    </Modal>
  );
}
