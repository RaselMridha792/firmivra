'use client';

import type { EsignAccessRole, EsignTemplateRow } from '@firmivra/types';
import { Badge, Checkbox, Input, Select, Table, type Column } from '@firmivra/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { EsignGate } from '../../../../../../components/esign/esign-gate';
import { VISIBILITY_LABELS } from '../../../../../../components/esign/field-labels';
import { FolderBar, MoveToFolder } from '../../../../../../components/esign/folders';
import { count, shortDate } from '../../../../../../components/esign/format';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { shouldRetry, useApiQuery } from '../../../../../../lib/query';
import { TEMPLATES } from './keys';

const COLUMNS: Column<EsignTemplateRow>[] = [
  {
    id: 'name',
    label: 'Template',
    cell: (t) => (
      <div className="flex flex-col">
        <Link href={`/firm-sign/templates/${t.id}`} className="font-medium text-link">
          {t.name}
        </Link>
        {t.description && <span className="text-sm text-muted">{t.description}</span>}
      </div>
    ),
  },
  {
    id: 'visibility',
    label: 'Who can use it',
    cell: (t) => (
      <Badge tone={t.visibility === 'FIRM' ? 'info' : 'neutral'}>
        {VISIBILITY_LABELS[t.visibility]}
      </Badge>
    ),
  },
  { id: 'owner', label: 'Owner', cell: (t) => t.owner.name },
  {
    id: 'size',
    label: 'Pages and roles',
    cell: (t) => `${count(t.pageCount, 'page')}, ${count(t.roleCount, 'role')}`,
  },
  { id: 'version', label: 'Version', cell: (t) => t.version },
  { id: 'updated', label: 'Updated', cell: (t) => shortDate(t.updatedAt) },
];

/** FS-R35: the Folder column. Whoever may change the template moves it; others see the name. */
const folderColumn = (names: Map<string, string>): Column<EsignTemplateRow> => ({
  id: 'folder',
  label: 'Folder',
  cell: (t) =>
    t.canEdit && !t.archivedAt ? (
      <MoveToFolder
        kind="TEMPLATE"
        itemName={t.name}
        folderId={t.folderId}
        move={(folderId) => api.esign.folders.moveTemplate(t.id, { folderId })}
      />
    ) : (
      <span className="text-muted">{(t.folderId && names.get(t.folderId)) || '–'}</span>
    ),
});

/** FS-R35: newest change first unless the user picks another order. */
const SORTS = [
  { value: '', label: 'Recently updated' },
  { value: 'updated-asc', label: 'Least recently updated' },
  { value: 'name-asc', label: 'Name A–Z' },
  { value: 'name-desc', label: 'Name Z–A' },
] as const;
type SortKey = (typeof SORTS)[number]['value'];
const sortQuery = (key: SortKey) =>
  key === 'name-asc'
    ? ({ sort: 'name', direction: 'asc' } as const)
    : key === 'name-desc'
      ? ({ sort: 'name', direction: 'desc' } as const)
      : key === 'updated-asc'
        ? ({ sort: 'updated', direction: 'asc' } as const)
        : {};

/** /firm-sign/templates: the templates the caller may use, newest first. */
export function TemplatesList() {
  return <EsignGate>{(role) => <Templates role={role} />}</EsignGate>;
}

function Templates({ role }: { role: EsignAccessRole | null }) {
  const [q, setQ] = useState('');
  const [archived, setArchived] = useState(false);
  // FS-R35: the folder filter ('' all, 'none' in no folder, or one folder) and the order.
  const [folder, setFolder] = useState('');
  const [sort, setSort] = useState<SortKey>('');
  // Typing waits a moment before it searches.
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(q.trim()), 300);
    return () => clearTimeout(timer);
  }, [q]);
  const list = useQuery({
    queryKey: [...TEMPLATES, 'list', search, archived, folder, sort],
    queryFn: () =>
      api.esign.templates.list({
        ...(search && { q: search }),
        archived,
        ...(folder && { folderId: folder }),
        ...sortQuery(sort),
      }),
    // The old rows stay while the next search loads, so the table doesn't flash empty.
    placeholderData: keepPreviousData,
    retry: shouldRetry,
  });
  const folders = useApiQuery(['esign', 'folders', 'TEMPLATE', {}], () =>
    api.esign.folders.list({ kind: 'TEMPLATE' }),
  );
  const folderNames = new Map((folders.data?.items ?? []).map((f) => [f.id, f.name]));
  return (
    <div className="flex flex-col gap-6">
      <h1 data-testid="page-title" className="font-display text-3xl text-heading">
        Signing templates
      </h1>
      <p className="text-muted">
        A template keeps a prepared request&apos;s pages, roles, fields and settings for the next
        one.
      </p>
      <div className="flex flex-wrap items-end gap-4">
        <div className="w-full max-w-sm">
          <Input
            label="Search templates"
            type="search"
            maxLength={100}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <Checkbox
          label="Show archived"
          checked={archived}
          onChange={(e) => setArchived(e.target.checked)}
        />
        <div className="w-full max-w-xs">
          <Select
            label="Sort by"
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            options={SORTS.map((o) => ({ value: o.value, label: o.label }))}
          />
        </div>
      </div>
      <FolderBar
        kind="TEMPLATE"
        value={folder}
        onChange={setFolder}
        canManage={role !== 'VIEWER'}
      />
      {list.isError && !list.data ? (
        <p role="alert" className="text-danger">
          {errorMessage(list.error)}
        </p>
      ) : (
        <Table
          caption="Signing templates"
          rows={list.data?.items ?? []}
          columns={[...COLUMNS, folderColumn(folderNames)]}
          rowKey={(t) => t.id}
          loading={list.isPending}
          pageSize={25}
          emptyTitle={archived ? 'No archived templates' : 'No templates yet'}
          emptyText={
            search
              ? 'No template matches that search.'
              : folder
                ? 'No template in this folder.'
                : 'Templates saved from a prepared request appear here.'
          }
        />
      )}
    </div>
  );
}
