'use client';

import type {
  BookkeepingCustomSection,
  BookkeepingReportPreview,
  BookkeepingReportRow,
} from '@firmivra/types';
import { Button, Checkbox, Input, Modal, Textarea } from '@firmivra/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import type { Notice } from './bookkeeping-actions';
import { BK_ERRORS, BK_KEY } from './bookkeeping-shared';
import { Figures } from './report-figures-dialog';

// Bookkeeping Review 3 (Flow-N11, option B, approved by Rasel Dec 17): a Custom report is set up
// here before it goes for review: its title, the sections it shows (in this order), the accounts
// and categories it covers (none chosen: all of them) and notes printed with the figures. Saving
// works the figures out again from the client's ledger; generating stores them as a version.

/** The sections, in the order a Custom report shows them. */
export const CUSTOM_SECTIONS: { key: BookkeepingCustomSection; label: string }[] = [
  { key: 'INCOME', label: 'Income' },
  { key: 'COST_OF_GOODS', label: 'Cost of goods sold' },
  { key: 'EXPENSES', label: 'Expenses' },
  { key: 'BY_CATEGORY', label: 'All lines by category' },
  { key: 'BY_ACCOUNT', label: 'Money in and out by account' },
  { key: 'UNCATEGORIZED', label: 'Uncategorized lines' },
];

const CUSTOM_ERRORS = {
  ...BK_ERRORS,
  DUPLICATE: 'This client already has a custom report of that title for the period.',
};

/** Whether a report is set up here: a Custom report before it goes for review. */
export const canEditCustom = (r: Pick<BookkeepingReportRow, 'reportType' | 'status'>) =>
  r.reportType === 'CUSTOM' && (r.status === 'NOT_STARTED' || r.status === 'IN_PROGRESS');

/** A list of checkboxes; none ticked means all of them. */
function Choices({
  legend,
  all,
  items,
  chosen,
  onChange,
}: {
  legend: string;
  all: string;
  items: { id: string; name: string }[];
  chosen: string[];
  onChange: (ids: string[]) => void;
}) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="text-sm font-medium text-heading">{legend}</legend>
      <p className="text-xs text-muted">{chosen.length ? `${chosen.length} chosen` : all}</p>
      {items.length ? (
        <div className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-control border border-border p-2">
          {items.map((x) => (
            <Checkbox
              key={x.id}
              label={x.name}
              checked={chosen.includes(x.id)}
              onChange={(e) =>
                onChange(e.target.checked ? [...chosen, x.id] : chosen.filter((id) => id !== x.id))
              }
            />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted">None yet.</p>
      )}
    </fieldset>
  );
}

export function CustomReportDialog({
  row,
  onClose,
  onNotice,
}: {
  row: BookkeepingReportRow;
  onClose: () => void;
  onNotice: Notice;
}) {
  const qc = useQueryClient();
  const saved = row.customDefinition;
  const accounts = useQuery({
    queryKey: [...BK_KEY, 'accounts', row.bookkeepingClientId],
    queryFn: () => api.bookkeeping.accounts(row.bookkeepingClientId),
  });
  const categories = useQuery({
    queryKey: [...BK_KEY, 'categories', row.bookkeepingClientId],
    queryFn: () => api.bookkeeping.categories(row.bookkeepingClientId),
  });
  const [name, setName] = useState(row.customName ?? row.name);
  const [sections, setSections] = useState<BookkeepingCustomSection[]>(
    saved?.sections ?? ['INCOME', 'COST_OF_GOODS', 'EXPENSES'],
  );
  const [accountIds, setAccountIds] = useState<string[]>(saved?.filters.accountIds ?? []);
  const [categoryIds, setCategoryIds] = useState<string[]>(saved?.filters.categoryIds ?? []);
  const [notes, setNotes] = useState(saved?.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [preview, setPreview] = useState<BookkeepingReportPreview>();

  const accountItems = (accounts.data?.items ?? []).filter(
    (a) => !a.archived || accountIds.includes(a.id),
  );
  const categoryItems = (categories.data?.items ?? []).filter(
    (c) => c.active || categoryIds.includes(c.id),
  );
  const nameError = name.trim() ? undefined : 'Enter a title.';
  const sectionsError = sections.length ? undefined : 'Choose at least one section.';

  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const out = await api.bookkeeping.saveReportDefinition(row.id, {
        name: name.trim(),
        // In the order the report shows them.
        sections: CUSTOM_SECTIONS.map((s) => s.key).filter((k) => sections.includes(k)),
        filters: { accountIds, categoryIds },
        notes: notes.trim() || null,
      });
      setPreview(out);
      await qc.invalidateQueries({ queryKey: [...BK_KEY] });
      onNotice('Custom report saved and recalculated.', 'success');
    } catch (e) {
      setError(errorMessage(e, CUSTOM_ERRORS));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title="Edit Custom Report"
      subtitle={`${row.client.displayName} · ${row.periodLabel}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {preview ? 'Done' : 'Cancel'}
          </Button>
          <Button disabled={busy || !!nameError || !!sectionsError} onClick={() => void save()}>
            Save &amp; Recalculate
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5" data-testid="custom-report">
        <Input
          label="Title"
          value={name}
          maxLength={120}
          error={nameError}
          onChange={(e) => setName(e.target.value)}
        />
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium text-heading">Sections</legend>
          <p className="text-xs text-muted">
            Income, Cost of goods sold and Expenses together also give net income.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {CUSTOM_SECTIONS.map((s) => (
              <Checkbox
                key={s.key}
                label={s.label}
                checked={sections.includes(s.key)}
                onChange={(e) =>
                  setSections(
                    e.target.checked ? [...sections, s.key] : sections.filter((k) => k !== s.key),
                  )
                }
              />
            ))}
          </div>
          {sectionsError ? (
            <p role="alert" className="text-sm text-danger">
              {sectionsError}
            </p>
          ) : null}
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Choices
            legend="Accounts"
            all="All accounts"
            items={accountItems}
            chosen={accountIds}
            onChange={setAccountIds}
          />
          <Choices
            legend="Categories"
            all="All categories (a category filter leaves out transfers and uncategorized lines)"
            items={categoryItems}
            chosen={categoryIds}
            onChange={setCategoryIds}
          />
        </div>
        <Textarea
          label="Notes"
          hint="Printed with the figures, for whoever reads the report."
          rows={3}
          maxLength={2000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        {preview ? (
          <section className="flex flex-col gap-3" aria-label="Recalculated figures">
            <h3 className="text-sm font-semibold text-heading">Recalculated figures</h3>
            {preview.figures ? (
              <Figures f={preview.figures} clientName={row.client.displayName} basis={row.basis} />
            ) : (
              <p className="text-sm text-text" data-testid="custom-reason">
                {preview.reason}
              </p>
            )}
          </section>
        ) : null}
      </div>
    </Modal>
  );
}
