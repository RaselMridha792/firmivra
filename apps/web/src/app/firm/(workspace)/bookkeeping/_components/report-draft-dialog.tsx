'use client';

import type { BookkeepingReportRow } from '@firmivra/types';
import { Button, Input, Modal, Textarea } from '@firmivra/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import type { Notice } from './bookkeeping-actions';
import { BK_ERRORS, BK_KEY, dayText } from './bookkeeping-shared';
import { cents, dollars } from './recon-parts';
import { Figures } from './report-figures-dialog';
import { SentBackLine } from './sent-back-line';

// Bookkeeping Review 3 (Connected Reporting, Open Draft): an in-progress P&L opens as a draft, so
// staff can change its figures and notes before sending it for review. Figures entered in
// Firmivra are the period's income and expenses; ledger figures change in Transactions. The note
// is the report's note for the reviewer.

/** Whether a P&L report can be opened as a draft: only while it is in progress. */
export const canOpenDraft = (r: Pick<BookkeepingReportRow, 'reportType' | 'status'>) =>
  r.reportType === 'PROFIT_LOSS' && r.status === 'IN_PROGRESS';

export function ReportDraftDialog({
  row,
  onClose,
  onNotice,
}: {
  row: BookkeepingReportRow;
  onClose: () => void;
  onNotice: Notice;
}) {
  const qc = useQueryClient();
  const preview = useQuery({
    queryKey: [...BK_KEY, 'report-preview', row.id],
    queryFn: () => api.bookkeeping.reportPreview(row.id),
  });
  const client = useQuery({
    queryKey: [...BK_KEY, 'client', row.bookkeepingClientId],
    queryFn: () => api.bookkeeping.getClient(row.bookkeepingClientId),
  });
  const period = useQuery({
    queryKey: [...BK_KEY, 'period', row.periodId],
    queryFn: () => api.bookkeeping.getPeriod(row.periodId!),
    enabled: !!row.periodId,
  });
  const manual = client.data?.pnlSource === 'MANUAL' && !!row.periodId;
  const p = period.data;
  // The figures are edited only once the period's saved ones are in: an edit typed before they
  // load was compared with empty values and then silently not saved (quarantined Dec 16).
  const editable = manual && !!p;
  // Edits start empty (undefined) and fall back to what is saved, so a late load fills them.
  const [income, setIncome] = useState<string>();
  const [expenses, setExpenses] = useState<string>();
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string>();

  const savedIncome = p?.incomeCents == null ? '' : dollars(p.incomeCents);
  const savedExpenses = p?.expensesCents == null ? '' : dollars(p.expensesCents);
  const incomeText = income ?? savedIncome;
  const expensesText = expenses ?? savedExpenses;
  const noteText = note ?? row.preparerNote ?? '';
  const figuresChanged = editable && (incomeText !== savedIncome || expensesText !== savedExpenses);
  const noteChanged = noteText.trim() !== (row.preparerNote ?? '');
  const badMoney = [incomeText, expensesText].some(
    (v) => v.trim() !== '' && !Number.isFinite(cents(v)),
  );
  const figuresError = badMoney
    ? 'Enter amounts in dollars, for example 1250.00.'
    : !!incomeText.trim() !== !!expensesText.trim()
      ? 'Enter income and expenses together.'
      : undefined;

  /** Saves what changed; true when nothing failed. */
  const save = async (): Promise<boolean> => {
    setError(undefined);
    setSaved(false);
    try {
      if (figuresChanged && p) {
        await api.bookkeeping.updatePeriod(p.id, {
          incomeCents: incomeText.trim() ? cents(incomeText) : null,
          expensesCents: expensesText.trim() ? cents(expensesText) : null,
        });
      }
      if (noteChanged) {
        await api.bookkeeping.updateReport(row.id, { preparerNote: noteText.trim() || null });
      }
      if (figuresChanged || noteChanged) {
        await qc.invalidateQueries({ queryKey: [...BK_KEY] });
        setIncome(undefined);
        setExpenses(undefined);
      }
      return true;
    } catch (e) {
      setError(errorMessage(e, BK_ERRORS));
      return false;
    }
  };

  const changed = figuresChanged || noteChanged;
  const f = preview.data;
  return (
    <Modal
      open
      title={`${row.name}: Draft`}
      subtitle={
        f?.period
          ? `${row.client.displayName} · ${dayText(f.period.start)} – ${dayText(f.period.end)}`
          : `${row.client.displayName} · ${row.periodLabel}`
      }
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="secondary"
            disabled={busy || !changed || !!figuresError}
            onClick={async () => {
              setBusy(true);
              if (await save()) setSaved(true);
              setBusy(false);
            }}
          >
            Save Draft
          </Button>
          <Button
            disabled={busy || !!figuresError}
            onClick={async () => {
              setBusy(true);
              try {
                if (!(await save())) return;
                await api.bookkeeping.submitReport(row.id);
                await qc.invalidateQueries({ queryKey: [...BK_KEY] });
                onNotice('Sent for review.', 'success');
                onClose();
              } catch (e) {
                setError(errorMessage(e, BK_ERRORS));
              } finally {
                setBusy(false);
              }
            }}
          >
            Send for Review
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4" data-testid="report-draft">
        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold text-heading">Figures</h3>
          {preview.isPending ? (
            <p className="text-sm text-muted">Working out the figures…</p>
          ) : f?.figures ? (
            <Figures f={f.figures} clientName={row.client.displayName} basis={row.basis} />
          ) : f ? (
            <p className="text-sm text-text" data-testid="draft-reason">
              {f.reason}
            </p>
          ) : null}
          {manual && !editable ? (
            period.isError ? (
              <p role="alert" className="text-sm text-danger">
                {errorMessage(period.error, BK_ERRORS)}
              </p>
            ) : (
              <p className="text-sm text-muted">Loading the period&apos;s figures…</p>
            )
          ) : editable ? (
            <div className="grid gap-3 sm:grid-cols-2" data-testid="draft-figures">
              <Input
                label="Total income ($)"
                inputMode="decimal"
                value={incomeText}
                onChange={(e) => {
                  setIncome(e.target.value);
                  setSaved(false);
                }}
              />
              <Input
                label="Total expenses ($)"
                inputMode="decimal"
                value={expensesText}
                onChange={(e) => {
                  setExpenses(e.target.value);
                  setSaved(false);
                }}
              />
              {figuresError ? (
                <p role="alert" className="text-sm text-danger sm:col-span-2">
                  {figuresError}
                </p>
              ) : (
                <p className="text-xs text-muted sm:col-span-2">
                  The period&apos;s figures entered in Firmivra. Saving updates the draft above.
                </p>
              )}
            </div>
          ) : client.data ? (
            <p className="text-sm text-muted" data-testid="draft-ledger">
              These figures come from the client&apos;s ledger. Change a transaction in{' '}
              <Link
                href={`/bookkeeping/clients/${row.bookkeepingClientId}?tab=transactions`}
                className="font-medium text-link underline"
              >
                Transactions
              </Link>{' '}
              and the draft follows.
            </p>
          ) : null}
        </section>
        {row.sentBack ? (
          <p className="rounded-control bg-subtle p-3">
            <SentBackLine sentBack={row.sentBack} />
          </p>
        ) : null}
        <Textarea
          label="Notes for the reviewer"
          hint="What changed, or what the reviewer should check."
          maxLength={1000}
          rows={3}
          value={noteText}
          onChange={(e) => {
            setNote(e.target.value);
            setSaved(false);
          }}
        />
        {saved ? (
          <p role="status" className="text-sm text-success" data-testid="draft-saved">
            Draft saved.
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
