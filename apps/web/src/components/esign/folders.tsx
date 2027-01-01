'use client';

import {
  ESIGN_ERRORS,
  ESIGN_FOLDER_KIND_LABELS,
  type EsignFolder,
  type EsignFolderKind,
  type ListEsignFoldersQuery,
} from '@firmivra/types';
import { Button, Input, Modal, Select } from '@firmivra/ui';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { useApiMutation, useApiQuery } from '../../lib/query';

// FS-R35: Firm Sign folders. One flat set per kind (templates, drafts, signed files): filter a
// list by folder, create, rename, delete an empty one, find one by name, sort by name or by last
// change, and move a row in or out.

/** Every folder query starts with this; a change refreshes the lists and their counts too. */
const FOLDERS = ['esign', 'folders'] as const;
const ESIGN = ['esign'] as const;

const useFolders = (kind: EsignFolderKind, query: Omit<ListEsignFoldersQuery, 'kind'> = {}) =>
  useApiQuery([...FOLDERS, kind, query], () => api.esign.folders.list({ kind, ...query }));

const message = (e: unknown) => errorMessage(e, ESIGN_ERRORS);

/** The list's folder filter ('' all, 'none' in no folder, or a folder id) and Manage folders. */
export function FolderBar({
  kind,
  value,
  onChange,
  canManage,
}: {
  kind: EsignFolderKind;
  value: string;
  onChange: (folder: string) => void;
  canManage: boolean;
}) {
  const folders = useFolders(kind);
  const [managing, setManaging] = useState(false);
  const items = folders.data?.items ?? [];
  // A folder deleted (here or elsewhere) stops filtering.
  const data = folders.data;
  useEffect(() => {
    if (value && value !== 'none' && data && !data.items.some((f) => f.id === value)) {
      onChange('');
    }
  }, [value, data, onChange]);
  return (
    <div className="flex flex-wrap items-end gap-3" data-testid={`folder-bar-${kind}`}>
      <div className="w-full max-w-xs">
        <Select
          label="Folder"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          options={[
            { value: '', label: 'All folders' },
            { value: 'none', label: 'Not in a folder' },
            ...items.map((f) => ({ value: f.id, label: `${f.name} (${f.itemCount})` })),
          ]}
        />
      </div>
      {canManage && (
        <Button variant="outline" onClick={() => setManaging(true)}>
          Manage folders
        </Button>
      )}
      {managing && <ManageFolders kind={kind} onClose={() => setManaging(false)} />}
    </div>
  );
}

const SORTS: {
  value: string;
  label: string;
  sort: 'name' | 'updated';
  direction: 'asc' | 'desc';
}[] = [
  { value: 'name-asc', label: 'Name A–Z', sort: 'name', direction: 'asc' },
  { value: 'name-desc', label: 'Name Z–A', sort: 'name', direction: 'desc' },
  { value: 'updated-desc', label: 'Recently changed', sort: 'updated', direction: 'desc' },
  { value: 'updated-asc', label: 'Least recently changed', sort: 'updated', direction: 'asc' },
];

function ManageFolders({ kind, onClose }: { kind: EsignFolderKind; onClose: () => void }) {
  const [name, setName] = useState('');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(q.trim()), 300);
    return () => clearTimeout(timer);
  }, [q]);
  const [sortKey, setSortKey] = useState('name-asc');
  const sort = SORTS.find((s) => s.value === sortKey) ?? SORTS[0]!;
  const folders = useFolders(kind, {
    ...(search && { q: search }),
    sort: sort.sort,
    direction: sort.direction,
  });
  const create = useApiMutation(
    (folderName: string) => api.esign.folders.create({ name: folderName, kind }),
    { invalidate: ESIGN, onSuccess: () => setName('') },
  );
  const label = ESIGN_FOLDER_KIND_LABELS[kind].toLowerCase();
  return (
    <Modal
      open
      title="Manage folders"
      subtitle={`Folders for ${label}`}
      onClose={onClose}
      footer={
        <Button variant="outline" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate(name);
          }}
        >
          <div className="min-w-0 flex-1">
            <Input
              label="New folder name"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={!name.trim() || create.isPending}>
            Create folder
          </Button>
        </form>
        {create.error && (
          <p role="alert" className="text-sm text-danger">
            {message(create.error)}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Find a folder"
            type="search"
            maxLength={100}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <Select
            label="Sort folders"
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value)}
            options={SORTS.map(({ value, label: text }) => ({ value, label: text }))}
          />
        </div>
        {folders.isError ? (
          <p role="alert" className="text-sm text-danger">
            {message(folders.error)}
          </p>
        ) : folders.data && folders.data.items.length === 0 ? (
          <p className="text-sm text-muted">
            {search ? 'No folder matches that name.' : 'No folders yet.'}
          </p>
        ) : (
          <ul aria-label="Folders" className="flex flex-col divide-y divide-border">
            {(folders.data?.items ?? []).map((f) => (
              <FolderRow key={f.id} folder={f} />
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

function FolderRow({ folder }: { folder: EsignFolder }) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(folder.name);
  const rename = useApiMutation(
    (next: string) => api.esign.folders.rename(folder.id, { name: next }),
    { invalidate: ESIGN, onSuccess: () => setRenaming(false) },
  );
  const remove = useApiMutation(() => api.esign.folders.remove(folder.id), { invalidate: ESIGN });
  const error = rename.error ?? remove.error;
  return (
    <li className="flex flex-col gap-2 py-3" data-testid="folder-row">
      {renaming ? (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            rename.mutate(name);
          }}
        >
          <div className="min-w-0 flex-1">
            <Input
              label={`New name for ${folder.name}`}
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={!name.trim() || rename.isPending}>
            Save
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setRenaming(false);
              setName(folder.name);
              rename.reset();
            }}
          >
            Cancel
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <span className="min-w-0 flex-1 font-medium text-text">
            {folder.name}{' '}
            <span className="text-sm font-normal text-muted">({folder.itemCount})</span>
          </span>
          <Button
            variant="outline"
            aria-label={`Rename ${folder.name}`}
            onClick={() => setRenaming(true)}
          >
            Rename
          </Button>
          <Button
            variant="outline"
            aria-label={`Delete ${folder.name}`}
            disabled={remove.isPending}
            onClick={() => remove.mutate(undefined)}
          >
            Delete
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {message(error)}
        </p>
      )}
    </li>
  );
}

/** A row's folder: pick one of its kind, or "Not in a folder". */
export function MoveToFolder({
  kind,
  itemName,
  folderId,
  move,
}: {
  kind: EsignFolderKind;
  itemName: string;
  folderId: string | null | undefined;
  move: (folderId: string | null) => Promise<unknown>;
}) {
  const folders = useFolders(kind);
  const moving = useApiMutation((next: string | null) => move(next), { invalidate: ESIGN });
  return (
    <div className="flex min-w-40 flex-col gap-1">
      <Select
        label={`Folder for ${itemName}`}
        hideLabel
        value={folderId ?? ''}
        disabled={moving.isPending}
        onChange={(e) => moving.mutate(e.target.value || null)}
        options={[
          { value: '', label: 'Not in a folder' },
          ...(folders.data?.items ?? []).map((f) => ({ value: f.id, label: f.name })),
        ]}
      />
      {moving.error && (
        <p role="alert" className="text-xs text-danger">
          {message(moving.error)}
        </p>
      )}
    </div>
  );
}
