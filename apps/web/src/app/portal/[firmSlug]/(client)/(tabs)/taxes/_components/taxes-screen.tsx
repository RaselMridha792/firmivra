'use client';

import { DOCUMENT_ERRORS, type MyTaxReturn, type MyTaxReturnsQuery } from '@firmivra/types';
import { Badge, Button, Card, type Column, Select, Table } from '@firmivra/ui';
import {
  BriefcaseBusiness,
  ChartColumn,
  ChevronRight,
  Download,
  FileText,
  type LucideIcon,
  UserRound,
} from 'lucide-react';
import { useParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { PageState } from '../../../../../../../components/page-state';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';
import { useListParams, usePagedRows, useScrollRestore } from '../../../_components/list-state';
import { TaxYearStatus } from './tax-cards';

const STATUS: Record<MyTaxReturn['status'], [string, 'info' | 'success' | 'warning' | 'danger']> = {
  IN_PROGRESS: ['In Progress', 'warning'],
  FILED: ['Filed', 'info'],
  ACCEPTED: ['Accepted', 'success'],
  REJECTED: ['Rejected', 'danger'],
  COMPLETED: ['Completed', 'success'],
};

type Kind = 'quarterly' | 'personal' | 'business';
const KINDS: [Kind, LucideIcon, string, string, MyTaxReturnsQuery][] = [
  [
    'quarterly',
    ChartColumn,
    'Quarterly Taxes',
    'View and manage your quarterly estimated tax returns.',
    { kind: 'quarterly' },
  ],
  [
    'personal',
    UserRound,
    'Annual Personal Taxes',
    'View and manage your individual tax returns.',
    { kind: 'annual', filingType: 'INDIVIDUAL' },
  ],
  [
    'business',
    BriefcaseBusiness,
    'Annual Business Taxes',
    'View and manage your business tax returns.',
    { kind: 'annual', filingType: 'BUSINESS' },
  ],
];

const day = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

/**
 * "Tax Returns" (docs/mockups/client-portal/Taxes tab.png, N06): the returns by year with the
 * three kind filters, each year's status from the firm, and the Tax Return Payment card. A
 * return's PDF downloads once it has passed its scan (`document` is set then).
 */
export function TaxesScreen() {
  const { firmSlug: slug } = useParams<{ firmSlug: string }>();
  // Client Portal Review 3 R02: the year and kind are in the address, so Back keeps them.
  const list$ = useListParams();
  const year = /^\d{4}$/.test(list$.get('year')) ? list$.get('year') : '';
  // The client's own choice ends a notice's focus (the lead's Dec 13 review of R09): otherwise a
  // reload or Back would jump back to the return's year.
  const setYear = (next: string) => list$.set({ year: next, page: null, return: null });
  const kind = KINDS.find(([k]) => k === list$.get('kind'))?.[0] ?? null;
  const setKind = (next: Kind | null) => list$.set({ kind: next, page: null, return: null });
  const filtered = Boolean(year || kind);
  const filter = KINDS.find(([k]) => k === kind)?.[4] ?? {};
  const query: MyTaxReturnsQuery = { ...filter, taxYear: year ? Number(year) : undefined };
  const all = useApiQuery(['my-tax-returns', slug, {}], () => api.myTaxReturns(slug).list());
  const list = useApiQuery(['my-tax-returns', slug, query], () =>
    api.myTaxReturns(slug).list(query),
  );
  useScrollRestore(list.isSuccess);
  // Client Portal Review 3 R09: `?return=<id>` (from a notice) opens the list on that return:
  // its year chosen, the row marked and scrolled to. A return no longer listed says so.
  const focusId = list$.get('return');
  const focused = (all.data ?? []).find((r) => r.id === focusId) ?? null;
  const focusGone = Boolean(focusId) && all.isSuccess && focused === null;
  const yearSetRef = useRef(false);
  useEffect(() => {
    if (!focused || yearSetRef.current) return;
    yearSetRef.current = true;
    if (year !== String(focused.taxYear)) {
      list$.set({ year: String(focused.taxYear), kind: null, page: null });
    }
  }, [focused, year, list$]);
  const scrolledRef = useRef(false);
  useEffect(() => {
    if (!focused || scrolledRef.current || !list.isSuccess) return;
    const row = document.getElementById(`return-${focused.id}`);
    if (!row) return;
    scrolledRef.current = true;
    row.scrollIntoView({ block: 'center' });
  });
  const years = [...new Set((all.data ?? []).map((r) => r.taxYear))];
  const download = useApiMutation(async (id: string) => {
    const link = await api.myDocuments(slug).download(id);
    window.location.assign(link.url);
  });
  const columns: Column<MyTaxReturn>[] = [
    {
      id: 'year',
      label: 'Tax Year',
      cell: (r) => (
        <span id={`return-${r.id}`} className="flex flex-wrap items-center gap-2">
          {r.quarter ? `${r.taxYear} Q${r.quarter}` : r.taxYear}
          {r.id === focusId ? <Badge tone="info">This return</Badge> : null}
        </span>
      ),
    },
    {
      id: 'type',
      label: 'Filing Type',
      cell: (r) =>
        `${r.filingType === 'BUSINESS' ? 'Business' : 'Individual'}${r.formType ? ` (${r.formType})` : ''}`,
    },
    {
      id: 'status',
      label: 'Status',
      cell: (r) => {
        const [label, tone] = STATUS[r.status];
        return <Badge tone={tone}>{label}</Badge>;
      },
    },
    {
      id: 'filed',
      label: 'Date Filed',
      cell: (r) => (r.filedOn ? day(r.filedOn) : 'Not filed yet'),
    },
    {
      id: 'actions',
      label: 'Actions',
      cell: (r) =>
        r.document ? (
          <Button
            variant="ghost"
            className="text-firm-text! underline"
            disabled={download.isPending}
            onClick={() => r.document && download.mutate(r.document.id)}
            aria-label={`Download ${r.document.fileName}`}
          >
            <Download aria-hidden className="size-4" /> Download
          </Button>
        ) : (
          <span className="text-sm text-muted">No copy yet</span>
        ),
    },
  ];
  // Client Portal Review 3 R02: the page is in the address, so Back and a reload keep it.
  const paged = usePagedRows(list.data ?? [], columns);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4">
      <Card className="grid min-w-0 grid-cols-1 gap-4">
        <header className="flex flex-col gap-4 md:flex-row md:items-start">
          <FileText
            aria-hidden
            className="size-16 shrink-0 rounded-full bg-folder-surface p-4 text-firm-text"
          />
          <div className="flex-1">
            <h1 className="font-display text-3xl font-bold text-heading">Tax Returns</h1>
            <p className="text-text">
              View, download, and manage your past and current tax returns. Need a copy of a prior
              year return? Let us know, we&apos;re here to help.
            </p>
          </div>
        </header>
        <div className="flex flex-wrap items-end gap-4">
          <h2 className="flex-1 font-display text-2xl font-bold text-heading">Your Tax Returns</h2>
          <div className="w-full md:w-48">
            <Select
              label="Tax Year"
              value={year}
              onChange={(e) => setYear(e.target.value)}
              options={[
                { value: '', label: 'All Years' },
                ...years.map((y) => ({ value: String(y), label: String(y) })),
              ]}
            />
          </div>
        </div>
        {focusGone ? (
          <p role="status" className="text-sm text-text">
            That return isn&apos;t in your list any more. Here are all your returns.
          </p>
        ) : null}
        {download.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(download.error, DOCUMENT_ERRORS)}
          </p>
        ) : null}
        <PageState query={list} isEmpty={() => false}>
          {() => (
            <Table
              caption="Your tax returns"
              rows={paged.rows}
              columns={columns}
              rowKey={(r) => r.id}
              pageSize={paged.pageSize}
              server={paged.server}
              // R09: with a year or kind chosen, an empty list means no match, not no returns.
              emptyTitle={filtered ? 'No returns match' : 'No tax returns yet'}
              emptyText={
                filtered
                  ? 'No return matches this year or kind. Clear the filters to see all your returns.'
                  : 'Your returns will appear here once your firm adds them.'
              }
            />
          )}
        </PageState>
        {filtered ? (
          <Button
            variant="secondary"
            className="justify-self-start border-firm-primary text-firm-text hover:bg-folder-surface"
            onClick={() => list$.set({ year: null, kind: null, page: null, return: null })}
          >
            Clear filters
          </Button>
        ) : null}
        <div role="group" aria-label="Kind of return" className="grid gap-3 md:grid-cols-3">
          {KINDS.map(([k, Icon, title, text]) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => setKind(kind === k ? null : k)}
              className={`flex items-center gap-3 rounded-card border p-4 text-left hover:bg-folder-hover ${kind === k ? 'border-firm-accent bg-folder-surface' : 'border-folder-border'}`}
            >
              <Icon aria-hidden className="size-10 shrink-0 text-action" />
              <span className="min-w-0 flex-1">
                <span className="block font-display text-lg font-bold text-heading">{title}</span>
                <span className="block text-sm text-text">{text}</span>
              </span>
              <ChevronRight aria-hidden className="size-5 shrink-0 text-action" />
            </button>
          ))}
        </div>
      </Card>
      {/* The Tax Return Payment card is in the right column (Taxes tab.png). */}
      <TaxYearStatus
        slug={slug}
        returns={all.data ?? []}
        returnStatus={(status) => STATUS[status][0]}
      />
    </div>
  );
}
