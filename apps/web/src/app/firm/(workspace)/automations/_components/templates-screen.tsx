'use client';

import type { AutomationTemplateRow } from '@firmivra/types';
import { type Column, Select, Table, Toast } from '@firmivra/ui';
import {
  ArrowLeft,
  Copy,
  DownloadSimple,
  MagnifyingGlass,
  Plus,
  Trash,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { ImportDialog, TemplatePreviewDialog } from './automation-dialogs';
import {
  AUTOMATIONS_KEY,
  AUTOMATION_ERRORS,
  MODULE_ICON,
  card,
  DayText,
  outlined,
  subtle,
  useAutomationRights,
} from './automations-shared';

/** /automations/templates: reusable rules: use, export, import, archive. */
export function TemplatesScreen() {
  const router = useRouter();
  // Automations Review 3 R33: importing, using and archiving a template need a write right, as
  // the API requires; a view-only member reads the list.
  const { write } = useAutomationRights();
  const [category, setCategory] = useState('');
  const [archived, setArchived] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [importing, setImporting] = useState(false);
  const [exported, setExported] = useState<string>();
  // Automations Review 3 R31: Use Template first shows what copies and what must be chosen.
  const [previewing, setPreviewing] = useState<AutomationTemplateRow>();
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const notice = (text: string, tone: 'success' | 'error') => setMessage({ text, tone });
  const term = useDeferredValue(search.trim());
  const catalog = useApiQuery([...AUTOMATIONS_KEY, 'catalog'], () => api.automations.catalog());
  const list = useApiQuery([...AUTOMATIONS_KEY, 'templates', term, category, archived, page], () =>
    api.automations.templates({
      ...(term ? { search: term } : {}),
      ...(category ? { category: category as 'CLIENTS' } : {}),
      includeArchived: archived,
      page,
      pageSize: 10,
    }),
  );
  const options = { invalidate: [...AUTOMATIONS_KEY] };
  const fail = (e: unknown) => notice(errorMessage(e, AUTOMATION_ERRORS), 'error');
  const use = useApiMutation((id: string) => api.automations.useTemplate(id), options);
  const archive = useApiMutation(
    (t: AutomationTemplateRow) =>
      t.archived ? api.automations.restoreTemplate(t.id) : api.automations.archiveTemplate(t.id),
    options,
  );
  const exportOne = useApiMutation((id: string) => api.automations.exportTemplate(id), {});
  const starters = useApiMutation(() => api.automations.installStarters(), options);
  const columns: Column<AutomationTemplateRow>[] = [
    {
      id: 'name',
      label: 'Template',
      cell: (t) => {
        const Glyph = MODULE_ICON[t.category];
        return (
          <span className="flex min-w-48 items-start gap-2">
            <Glyph aria-hidden weight="fill" className="mt-0.5 size-5 shrink-0 text-action" />
            <span>
              <span className="block font-medium text-heading">
                {t.name}
                {t.archived ? ' (archived)' : ''}
              </span>
              {t.description ? (
                <span className="block text-xs text-muted">{t.description}</span>
              ) : null}
              {t.integrationsMissing.length > 0 ? (
                <span
                  className="block text-xs text-warning"
                  data-testid="template-needs-connection"
                >
                  Needs a connection first: {t.integrationsMissing.map((m) => m.name).join(', ')}
                </span>
              ) : null}
            </span>
          </span>
        );
      },
    },
    { id: 'trigger', label: 'Trigger', cell: (t) => t.triggerSummary },
    { id: 'action-summary', label: 'Actions', cell: (t) => t.actionsSummary },
    { id: 'updated', label: 'Updated', cell: (t) => <DayText iso={t.updatedAt} /> },
  ];
  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="automation-templates">
      {previewing ? (
        <TemplatePreviewDialog
          id={previewing.id}
          name={previewing.name}
          pending={use.isPending}
          onClose={() => setPreviewing(undefined)}
          onUse={() =>
            use.mutate(previewing.id, {
              onSuccess: (r) => router.push(`/automations/${r.id}/edit`),
              onError: (e) => {
                setPreviewing(undefined);
                fail(e);
              },
            })
          }
        />
      ) : null}
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm">
        <Link href="/automations" aria-label="Back to Automation" className="text-link">
          <ArrowLeft aria-hidden weight="bold" className="size-4" />
        </Link>
        <Link href="/automations" className="text-link">
          Automation
        </Link>
        <span aria-hidden className="text-muted">
          ›
        </span>
        <span className="font-semibold text-heading">Templates</span>
      </nav>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-heading sm:text-4xl">
            Automation Templates
          </h1>
          <p className="text-base text-muted">Set up common workflows in a few clicks.</p>
        </div>
        {write ? (
          <div className="flex flex-wrap gap-3">
            <button type="button" className={outlined} onClick={() => setImporting(true)}>
              <DownloadSimple aria-hidden weight="bold" className="size-4" /> Import Template
            </button>
            <button
              type="button"
              className={outlined}
              disabled={starters.isPending}
              onClick={() =>
                starters.mutate(undefined, {
                  onSuccess: (r) =>
                    notice(`${r.alreadyThere} starter templates are in place.`, 'success'),
                  onError: fail,
                })
              }
            >
              <Plus aria-hidden weight="bold" className="size-4" /> Install starter templates
            </button>
          </div>
        ) : null}
      </header>
      {message ? (
        <Toast message={message.text} tone={message.tone} onDismiss={() => setMessage(undefined)} />
      ) : null}
      <section className={card} aria-label="Templates">
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <label className="flex h-10 w-full max-w-72 items-center gap-2 rounded-lg border border-divider bg-canvas px-3 text-muted focus-within:outline-2 focus-within:outline-focus">
            <MagnifyingGlass aria-hidden weight="bold" className="size-4 shrink-0" />
            <span className="sr-only">Search automation templates</span>
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search templates"
              className="w-full bg-transparent text-sm text-text outline-none placeholder:text-muted"
            />
          </label>
          <div className="w-52">
            <Select
              label="Category"
              hideLabel
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All categories' },
                ...(catalog.data?.modules ?? []).map((m) => ({ value: m.module, label: m.label })),
              ]}
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-text">
            <input
              type="checkbox"
              checked={archived}
              onChange={(e) => {
                setArchived(e.target.checked);
                setPage(1);
              }}
            />{' '}
            Show archived
          </label>
        </div>
        <div className="relative" data-testid="template-table">
          <Table
            rows={list.data?.items ?? []}
            columns={columns}
            rowKey={(t) => t.id}
            caption="Automation templates"
            dense
            noun="templates"
            pageSize={10}
            loading={list.isPending}
            emptyTitle={list.isError ? 'Templates are not available' : 'No templates'}
            emptyText={
              list.isError
                ? 'We could not load the templates. Try again in a moment.'
                : 'Install the starter templates, or save a rule as a template.'
            }
            rowActions={(t) => (
              <span className="flex items-center gap-2">
                {write ? (
                  <button
                    type="button"
                    className="rounded-control border border-action px-3 py-1 text-xs font-medium text-action hover:bg-accent-soft disabled:opacity-50"
                    // Automations Review 3 R34: a template that needs a connection still opens its
                    // preview, which says what to connect (its own Use Template stays off).
                    disabled={t.archived || use.isPending}
                    aria-label={`Use template ${t.name}`}
                    onClick={() => setPreviewing(t)}
                  >
                    Use Template
                  </button>
                ) : null}
                {write ? (
                  <button
                    type="button"
                    aria-label={`Export ${t.name}`}
                    className="inline-flex size-8 items-center justify-center rounded-lg text-heading hover:bg-canvas"
                    onClick={() =>
                      exportOne.mutate(t.id, {
                        onSuccess: (x) => setExported(JSON.stringify(x, null, 2)),
                        onError: fail,
                      })
                    }
                  >
                    <Copy aria-hidden weight="fill" className="size-4" />
                  </button>
                ) : null}
                {write ? (
                  <button
                    type="button"
                    aria-label={`${t.archived ? 'Restore' : 'Archive'} ${t.name}`}
                    className="inline-flex size-8 items-center justify-center rounded-lg text-danger hover:bg-canvas"
                    onClick={() => archive.mutate(t, { onError: fail })}
                  >
                    <Trash aria-hidden weight="fill" className="size-4" />
                  </button>
                ) : null}
              </span>
            )}
            server={{
              page: list.data?.page ?? 1,
              total: list.data?.total ?? 0,
              hasNext: (list.data?.page ?? 1) * 10 < (list.data?.total ?? 0),
              hasPrevious: (list.data?.page ?? 1) > 1,
              onNext: () => setPage(page + 1),
              onPrevious: () => setPage(Math.max(1, page - 1)),
              onPage: (n: number) => setPage(n),
              onSort: () => undefined,
            }}
          />
        </div>
      </section>
      {exported ? (
        <section className={card} aria-label="Exported template" data-testid="exported">
          <h2 className="mb-2 font-display text-lg font-bold text-heading">Exported template</h2>
          <p className="mb-2 text-sm text-text">
            Download the file, or copy this text, and import it into another Firmivra account.
          </p>
          <pre className="max-h-64 overflow-auto rounded-lg bg-canvas p-3 text-xs text-heading">
            {exported}
          </pre>
          <div className="mt-2 flex flex-wrap gap-2">
            {/* R24: the same text as a file, for Import Template's file choice. */}
            <button
              type="button"
              className={outlined}
              data-testid="download-exported"
              onClick={() => {
                const url = URL.createObjectURL(new Blob([exported], { type: 'application/json' }));
                const a = document.createElement('a');
                a.href = url;
                a.download = 'firmivra-automation-template.json';
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              <DownloadSimple aria-hidden weight="bold" className="size-4" /> Download file
            </button>
            <button type="button" className={subtle} onClick={() => setExported(undefined)}>
              Close
            </button>
          </div>
        </section>
      ) : null}
      {importing ? (
        <ImportDialog
          onClose={() => setImporting(false)}
          onDone={(name) => {
            setImporting(false);
            notice(`${name} imported.`, 'success');
          }}
        />
      ) : null}
    </div>
  );
}
