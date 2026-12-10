'use client';

import type { AuditEntry } from '@firmivra/types';
import { Button, Card, Input, PageHeader, Select, Table, type Column } from '@firmivra/ui';
import { CaretRight } from '@phosphor-icons/react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiQuery } from '../../../../../../lib/query';
import { useFirmTimeZone } from '../../_components/expiry';
import { useManager } from '../../_components/form-manage';

/**
 * Intake Forms Review 3 (R2-18c): Template History, for Owners and Admins. Every recorded action
 * on the firm's form templates (created, saved, published, duplicated, archived, restored, link
 * rotated) with the template's ID, title, the status it left, the action, when and who. Search by
 * name or ID; filter by dates, action or status. Read from the firm's audit log, so what the log
 * does not record (see the note) is not here either.
 */

const ACTIONS: { value: string; label: string; status: string }[] = [
  { value: 'created', label: 'Created', status: 'Draft' },
  { value: 'saved', label: 'Saved', status: 'Draft' },
  { value: 'published', label: 'Published', status: 'Published' },
  { value: 'duplicated', label: 'Duplicated', status: 'Draft' },
  { value: 'archived', label: 'Archived', status: 'Archived' },
  { value: 'restored', label: 'Restored', status: 'Restored' },
  { value: 'share_rotated', label: 'Share link replaced', status: 'Published' },
];
const actionOf = (action: string) =>
  ACTIONS.find((a) => action === `intake_form.${a.value}`) ?? {
    value: action,
    label: action.replace(/^intake_form\./, '').replace(/_/g, ' '),
    status: '—',
  };
const STATUSES = ['Draft', 'Published', 'Archived', 'Restored'];

/** A day's start or end in UTC for the API's range, from a yyyy-mm-dd input. */
const edge = (day: string, end: boolean) =>
  new Date(`${day}T${end ? '23:59:59.999' : '00:00:00.000'}Z`).toISOString();

export function TemplateHistory() {
  const manager = useManager();
  const timeZone = useFirmTimeZone();
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [limit, setLimit] = useState(100);
  const range = from && to ? { from: edge(from, false), to: edge(to, true) } : {};
  const rangeError = (from && !to) || (!from && to) ? 'Choose both dates, or neither.' : '';
  const log = useApiQuery(['intake-forms', 'templates', 'history', action, from, to], () =>
    api.auditLog.list({
      entityType: 'intake_form',
      ...(action ? { action: `intake_form.${action}` } : {}),
      ...range,
      limit: 100,
    }),
  );
  // Which recorded forms are templates (the library's own, active and archived).
  const templates = useApiQuery(['intake-forms', 'templates', 'history', 'ids'], async () => {
    const [active, archived] = await Promise.all([
      api.intakeForms.forms({ templates: 'true' }),
      api.intakeForms.forms({ templates: 'true', archived: 'true' }),
    ]);
    return new Set([...active, ...archived].map((f) => f.id));
  });

  const rows = useMemo(() => {
    const ids = templates.data;
    const q = search.trim().toLowerCase();
    return (log.data?.items ?? [])
      .filter((e) => !ids || (e.entity.id !== null && ids.has(e.entity.id)))
      .filter(
        (e) =>
          !q ||
          (e.entity.name ?? '').toLowerCase().includes(q) ||
          (e.entity.id ?? '').toLowerCase().includes(q),
      )
      .filter((e) => !status || actionOf(e.action).status === status)
      .slice(0, limit);
  }, [log.data, templates.data, search, status, limit]);

  if (!manager) {
    return (
      <Card>
        <p className="text-sm text-text" role="status">
          Template history is for the firm&apos;s Owners and Admins.
        </p>
      </Card>
    );
  }

  const when = (iso: string) =>
    new Date(iso).toLocaleString('en-US', {
      timeZone,
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZoneName: 'short',
    });
  const columns: Column<AuditEntry>[] = [
    {
      id: 'id',
      label: 'Template ID',
      cell: (e) => <span className="font-mono text-xs break-all text-text">{e.entity.id}</span>,
    },
    {
      id: 'title',
      label: 'Title',
      cell: (e) => (
        <span className="font-medium text-heading">
          {e.entity.deleted ? 'Deleted template' : (e.entity.name ?? '—')}
        </span>
      ),
    },
    { id: 'status', label: 'Status', cell: (e) => actionOf(e.action).status },
    { id: 'action', label: 'Action', cell: (e) => actionOf(e.action).label },
    { id: 'at', label: 'Date and time', cell: (e) => when(e.at) },
    { id: 'actor', label: 'By', cell: (e) => e.actor?.name ?? 'Firmivra (system)' },
  ];

  return (
    <div className="flex flex-col gap-4" data-testid="template-history">
      <PageHeader
        title="Template History"
        subtitle="Every recorded change to the firm's form templates: who did what, and when."
        above={
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-sm">
            <Link href="/intake-forms" className="text-muted hover:text-link">
              Intake Forms
            </Link>
            <CaretRight aria-hidden weight="bold" className="size-3 text-muted" />
            <Link href="/intake-forms/templates" className="text-muted hover:text-link">
              Form Templates
            </Link>
            <CaretRight aria-hidden weight="bold" className="size-3 text-muted" />
            <span aria-current="page" className="font-medium text-heading">
              History
            </span>
          </nav>
        }
      />
      <Card className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Input
            label="Search by name or ID"
            value={search}
            maxLength={100}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Select
            label="Action"
            value={action}
            onChange={(e) => setAction(e.target.value)}
            options={[
              { value: '', label: 'All actions' },
              ...ACTIONS.map((a) => ({ value: a.value, label: a.label })),
            ]}
          />
          <Select
            label="Status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            options={[
              { value: '', label: 'All statuses' },
              ...STATUSES.map((s) => ({ value: s, label: s })),
            ]}
          />
          <Input label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <Input label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        {rangeError ? (
          <p role="alert" className="text-sm text-danger">
            {rangeError}
          </p>
        ) : null}
        <p className="text-xs text-muted" data-testid="history-coverage">
          Without dates, the last 30 days are shown (a range can cover up to 366 days). History
          lists what Firmivra records for templates: creation, saves, publishing, duplicates,
          archiving, restoring and share-link changes. Edits made before this log began, and
          individual keystrokes in the builder, are not listed.
        </p>
      </Card>
      <Card>
        <Table
          rows={rows}
          columns={columns}
          rowKey={(e) => e.id}
          caption="Template history"
          dense
          noun="entries"
          pageSize={25}
          loading={log.isPending || templates.isPending}
          emptyTitle={log.isError ? 'History is not available' : 'No history matches'}
          emptyText={
            log.isError
              ? errorMessage(log.error)
              : 'No recorded template changes match these filters.'
          }
        />
        {(log.data?.items.length ?? 0) > limit ? (
          <Button variant="secondary" className="mt-3" onClick={() => setLimit((n) => n + 100)}>
            Show more
          </Button>
        ) : null}
      </Card>
    </div>
  );
}
