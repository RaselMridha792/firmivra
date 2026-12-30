'use client';

import type {
  BookkeepingReportDraft,
  BookkeepingReportFigures,
  BookkeepingReportRow,
} from '@firmivra/types';
import { Button, Input, Modal, Select, Textarea } from '@firmivra/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useFirmTimeZone } from '../../intake-forms/_components/expiry';
import type { Notice } from './bookkeeping-actions';
import { BK_ERRORS, BK_KEY, dateTimeText, dayText, money } from './bookkeeping-shared';
import { cents } from './recon-parts';
import { Figures } from './report-figures-dialog';
import { SentBackLine } from './sent-back-line';

// Bookkeeping Review 3 (Flow-N1 Open Draft, Flow-N10 draft report controls): a report in progress
// opens as a Firmivra draft, whatever its type. The draft shows the source figures, the scope and
// the sync status; staff add balanced adjustments (a debit and a credit between two of the
// client's categories, with a reason and optional evidence), attach supporting documents, write
// a note for the reviewer and recalculate. Nothing is written back: the ledger and the period's
// figures never change from here. A P&L made from figures entered for the period changes on the
// period's page instead.

/** Whether a report can be opened as a draft: any type, only while it is in progress. */
export const canOpenDraft = (r: Pick<BookkeepingReportRow, 'status'>) => r.status === 'IN_PROGRESS';

const SYNC_LABEL: Record<string, string> = {
  SYNCED: 'Synced',
  STALE: 'Out of date',
  NEVER: 'Never synced',
  ERROR: 'Sync error',
  NOT_CONNECTED: 'Not connected',
};

/** The draft's errors: a file attached twice is named as such. */
const DRAFT_ERRORS = {
  ...BK_ERRORS,
  DUPLICATE: 'That document is already attached to this report.',
};

/** A total's name: netIncomeCents is Net income. */
const totalName = (k: string) => {
  const s = k
    .replace(/Cents$/, '')
    .replace(/([A-Z])/g, ' $1')
    .toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** The money totals before and after the adjustments, side by side. */
function Compare({
  original,
  revised,
}: {
  original: BookkeepingReportFigures;
  revised: BookkeepingReportFigures;
}) {
  const keys = Object.keys(revised.totals).filter((k) => k.endsWith('Cents'));
  return (
    <table className="w-full text-sm" data-testid="draft-compare">
      <caption className="sr-only">Source and revised totals</caption>
      <thead>
        <tr className="text-left text-xs text-muted">
          <th className="py-1 font-medium">Total</th>
          <th className="py-1 text-right font-medium">Source</th>
          <th className="py-1 text-right font-medium">Revised</th>
          <th className="py-1 text-right font-medium">Change</th>
        </tr>
      </thead>
      <tbody>
        {keys.map((k) => {
          const a = original.totals[k] ?? 0;
          const b = revised.totals[k] ?? 0;
          return (
            <tr key={k} className="border-t border-border">
              <td className="py-1 text-text">{totalName(k)}</td>
              <td className="py-1 text-right tabular-nums">{money(a)}</td>
              <td className="py-1 text-right font-medium tabular-nums text-heading">{money(b)}</td>
              <td className="py-1 text-right tabular-nums text-muted">
                {b === a ? '—' : money(b - a)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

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
  const timeZone = useFirmTimeZone();
  const key = [...BK_KEY, 'report-draft', row.id];
  const draft = useQuery({ queryKey: key, queryFn: () => api.bookkeeping.reportDraft(row.id) });
  const ws = useQuery({
    queryKey: [...BK_KEY, 'client', row.bookkeepingClientId],
    queryFn: () => api.bookkeeping.getClient(row.bookkeepingClientId),
  });
  const engagementId = ws.data?.engagementId;
  const categories = useQuery({
    queryKey: [...BK_KEY, 'categories', row.bookkeepingClientId],
    queryFn: () => api.bookkeeping.categories(row.bookkeepingClientId),
  });
  const documents = useQuery({
    queryKey: [...BK_KEY, 'draft-documents', row.client.id, engagementId],
    queryFn: () => api.documents.list(row.client.id, { serviceId: engagementId, limit: 100 }),
    enabled: !!engagementId,
  });

  const [note, setNote] = useState<string>();
  const [debit, setDebit] = useState('');
  const [credit, setCredit] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [adjDoc, setAdjDoc] = useState('');
  const [evidenceDoc, setEvidenceDoc] = useState('');
  const [evidenceNote, setEvidenceNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);

  const d = draft.data;
  const noteText = note ?? d?.preparerNote ?? '';
  const noteChanged = !!d && noteText.trim() !== (d.preparerNote ?? '');
  const editable = !!d?.editable;
  const active = (categories.data?.items ?? []).filter((c) => c.active);
  const categoryOptions = [
    { value: '', label: 'Choose a category' },
    ...active.map((c) => ({ value: c.id, label: c.name })),
  ];
  const docs = documents.data?.items ?? [];
  const docOptions = (empty: string) => [
    { value: '', label: empty },
    ...docs.map((x) => ({ value: x.id, label: x.fileName })),
  ];
  const amountCents = amount.trim() ? cents(amount) : NaN;
  const adjError = !amount.trim()
    ? undefined
    : !Number.isFinite(amountCents) || amountCents <= 0
      ? 'Enter an amount above zero, for example 125.00.'
      : undefined;
  const canAdd =
    !!debit && !!credit && debit !== credit && !!reason.trim() && !adjError && !!amount.trim();

  /** Runs a draft change and shows the draft it answers with. */
  const change = async (run: () => Promise<BookkeepingReportDraft>, done: string) => {
    setBusy(true);
    setError(undefined);
    try {
      const next = await run();
      qc.setQueryData(key, next);
      onNotice(done, 'success');
      return true;
    } catch (e) {
      setError(errorMessage(e, DRAFT_ERRORS));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveNote = async (): Promise<boolean> => {
    if (!noteChanged) return true;
    try {
      await api.bookkeeping.updateReport(row.id, { preparerNote: noteText.trim() || null });
      await qc.invalidateQueries({ queryKey: [...BK_KEY] });
      setNote(undefined);
      return true;
    } catch (e) {
      setError(errorMessage(e, DRAFT_ERRORS));
      return false;
    }
  };

  return (
    <Modal
      open
      title={`${row.name}: Draft`}
      subtitle={
        d?.period
          ? `${row.client.displayName} · ${dayText(d.period.start)} – ${dayText(d.period.end)}`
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
            disabled={busy || !noteChanged}
            onClick={async () => {
              setBusy(true);
              setError(undefined);
              if (await saveNote()) setSaved(true);
              setBusy(false);
            }}
          >
            Save Draft
          </Button>
          <Button
            disabled={busy || !editable}
            onClick={async () => {
              setBusy(true);
              try {
                if (!(await saveNote())) return;
                await api.bookkeeping.submitReport(row.id);
                await qc.invalidateQueries({ queryKey: [...BK_KEY] });
                onNotice('Sent for review.', 'success');
                onClose();
              } catch (e) {
                setError(errorMessage(e, DRAFT_ERRORS));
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
      <div className="flex flex-col gap-5" data-testid="report-draft">
        {row.sentBack ? (
          <p className="rounded-control bg-subtle p-3">
            <SentBackLine sentBack={row.sentBack} />
          </p>
        ) : null}

        <section className="flex flex-col gap-2" aria-label="Scope and source">
          <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2" data-testid="draft-scope">
            <div className="flex gap-2">
              <dt className="text-muted">Basis</dt>
              <dd className="text-text">
                {row.basis === 'ACCRUAL' ? 'Accrual' : row.basis === 'CASH' ? 'Cash' : 'Not set'}
              </dd>
            </div>
            <div className="flex gap-2">
              <dt className="text-muted">Source</dt>
              <dd className="text-text">
                {d?.original
                  ? d.original.source === 'MANUAL'
                    ? 'Figures entered for the period'
                    : "The client's ledger"
                  : '—'}
              </dd>
            </div>
            <div className="flex gap-2 sm:col-span-2" data-testid="draft-sync">
              <dt className="text-muted">Sync</dt>
              <dd className="text-text">
                {d?.sync
                  ? `${d.sync.provider} · ${SYNC_LABEL[d.sync.status] ?? d.sync.status}${
                      d.sync.lastSyncedAt
                        ? ` · last synced ${dateTimeText(d.sync.lastSyncedAt, timeZone)}`
                        : ''
                    }`
                  : 'No accounting software connected'}
              </dd>
            </div>
          </dl>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="secondary"
              disabled={draft.isFetching}
              onClick={() => void draft.refetch()}
            >
              Recalculate
            </Button>
            {d ? (
              <span className="text-xs text-muted" data-testid="draft-calculated">
                Worked out {dateTimeText(d.calculatedAt, timeZone)} from the source as it is now.
              </span>
            ) : null}
          </div>
        </section>

        <section className="flex flex-col gap-3" aria-label="Figures">
          <h3 className="text-sm font-semibold text-heading">Figures</h3>
          {draft.isPending ? (
            <p className="text-sm text-muted">Working out the figures…</p>
          ) : draft.isError ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(draft.error, BK_ERRORS)}
            </p>
          ) : d?.revised && d.original ? (
            <>
              {d.adjustments.length ? <Compare original={d.original} revised={d.revised} /> : null}
              <Figures f={d.revised} clientName={row.client.displayName} basis={row.basis} />
            </>
          ) : d ? (
            <p className="text-sm text-text" data-testid="draft-reason">
              {d.reason}
            </p>
          ) : null}
          {d?.missingStatements.length ? (
            <p className="text-sm text-warning">
              No statement yet for {d.missingStatements.join(', ')}. The report can be generated
              once they are in.
            </p>
          ) : null}
          {d?.original?.source === 'MANUAL' ? (
            <p className="text-sm text-muted" data-testid="draft-manual">
              This P&amp;L comes from the income and expenses entered for the period. Change them on{' '}
              {row.periodId ? (
                <Link
                  href={`/bookkeeping/periods/${row.periodId}`}
                  className="font-medium text-link underline"
                >
                  the period&apos;s page
                </Link>
              ) : (
                "the period's page"
              )}
              ; the draft follows.
            </p>
          ) : d?.original ? (
            <p className="text-sm text-muted" data-testid="draft-ledger">
              Source figures come from the client&apos;s ledger. Correct a line in{' '}
              <Link
                href={`/bookkeeping/clients/${row.bookkeepingClientId}?tab=transactions`}
                className="font-medium text-link underline"
              >
                Transactions
              </Link>{' '}
              and Recalculate.
              {d.adjustable
                ? ' Adjustments below stay in this draft and never change the ledger.'
                : ' This report lists records or counts, so it takes no adjustments.'}
            </p>
          ) : null}
        </section>

        {d?.adjustable ? (
          <section className="flex flex-col gap-3" aria-label="Adjustments">
            <h3 className="text-sm font-semibold text-heading">Adjustments</h3>
            {d.adjustments.length ? (
              <ul className="flex flex-col gap-2" data-testid="draft-adjustments">
                {d.adjustments.map((a) => (
                  <li
                    key={a.id}
                    className="flex flex-wrap items-start justify-between gap-2 rounded-control border border-border p-3 text-sm"
                  >
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-medium text-heading">
                        Debit {a.debitCategory.name}, credit {a.creditCategory.name} ·{' '}
                        {money(a.amountCents)}
                      </span>
                      <span className="break-words text-text">{a.reason}</span>
                      <span className="text-xs text-muted">
                        {a.document ? `Evidence: ${a.document.fileName} · ` : ''}
                        {a.createdBy?.name ?? 'Someone'} · {dateTimeText(a.createdAt, timeZone)}
                      </span>
                    </span>
                    {editable ? (
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          void change(
                            () => api.bookkeeping.voidReportAdjustment(row.id, a.id),
                            'Adjustment removed.',
                          )
                        }
                      >
                        Remove
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">
                No adjustments. The figures are the source&apos;s.
              </p>
            )}
            {editable ? (
              <div className="grid gap-3 sm:grid-cols-2" data-testid="draft-add-adjustment">
                <Select
                  label="Debit category"
                  value={debit}
                  onChange={(e) => setDebit(e.target.value)}
                  options={categoryOptions}
                  hint="An expense goes up; income goes down."
                />
                <Select
                  label="Credit category"
                  value={credit}
                  onChange={(e) => setCredit(e.target.value)}
                  options={categoryOptions}
                  hint="Income goes up; an expense goes down."
                  error={debit && debit === credit ? 'Choose two different categories.' : undefined}
                />
                <Input
                  label="Amount ($)"
                  inputMode="decimal"
                  value={amount}
                  error={adjError}
                  onChange={(e) => setAmount(e.target.value)}
                />
                <Select
                  label="Evidence (optional)"
                  value={adjDoc}
                  onChange={(e) => setAdjDoc(e.target.value)}
                  options={docOptions('No document')}
                />
                <div className="sm:col-span-2">
                  <Textarea
                    label="Reason"
                    rows={2}
                    maxLength={1000}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Button
                    variant="secondary"
                    disabled={busy || !canAdd}
                    onClick={async () => {
                      const ok = await change(
                        () =>
                          api.bookkeeping.addReportAdjustment(row.id, {
                            debitCategoryId: debit,
                            creditCategoryId: credit,
                            amountCents,
                            reason: reason.trim(),
                            documentId: adjDoc || null,
                          }),
                        'Adjustment added.',
                      );
                      if (ok) {
                        setAmount('');
                        setReason('');
                        setAdjDoc('');
                      }
                    }}
                  >
                    Add Adjustment
                  </Button>
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        {d?.original ? (
          <section className="flex flex-col gap-3" aria-label="Supporting documents">
            <h3 className="text-sm font-semibold text-heading">Supporting documents</h3>
            {d.evidence.length ? (
              <ul className="flex flex-col gap-2" data-testid="draft-evidence">
                {d.evidence.map((e) => (
                  <li
                    key={e.id}
                    className="flex flex-wrap items-start justify-between gap-2 rounded-control border border-border p-3 text-sm"
                  >
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-medium text-heading">{e.document.fileName}</span>
                      {e.note ? <span className="break-words text-text">{e.note}</span> : null}
                      <span className="text-xs text-muted">
                        {e.createdBy?.name ?? 'Someone'} · {dateTimeText(e.createdAt, timeZone)}
                      </span>
                    </span>
                    {editable ? (
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          void change(
                            () => api.bookkeeping.removeReportEvidence(row.id, e.id),
                            'Document removed from the report.',
                          )
                        }
                      >
                        Remove
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">No supporting documents yet.</p>
            )}
            {editable ? (
              <div className="grid gap-3 sm:grid-cols-2" data-testid="draft-add-evidence">
                <Select
                  label="Document"
                  value={evidenceDoc}
                  onChange={(e) => setEvidenceDoc(e.target.value)}
                  options={docOptions(
                    documents.isPending ? 'Loading documents…' : 'Choose a document',
                  )}
                />
                <Input
                  label="What it shows (optional)"
                  value={evidenceNote}
                  maxLength={1000}
                  onChange={(e) => setEvidenceNote(e.target.value)}
                />
                <div className="sm:col-span-2">
                  <Button
                    variant="secondary"
                    disabled={busy || !evidenceDoc}
                    onClick={async () => {
                      const ok = await change(
                        () =>
                          api.bookkeeping.addReportEvidence(row.id, {
                            documentId: evidenceDoc,
                            note: evidenceNote.trim() || null,
                          }),
                        'Document attached to the report.',
                      );
                      if (ok) {
                        setEvidenceDoc('');
                        setEvidenceNote('');
                      }
                    }}
                  >
                    Attach Document
                  </Button>
                </div>
              </div>
            ) : null}
          </section>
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
