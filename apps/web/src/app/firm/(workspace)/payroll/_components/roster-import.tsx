'use client';

import { Button, Modal } from '@firmivra/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { errorMessage } from '../../../../../lib/errors';
import { usePayrollApi } from './payroll-api';
import { PAYROLL_ERRORS, PAYROLL_KEY, outlined } from './payroll-shared';
import { TEMPLATE, parseCsv, rosterRows, type RosterRow } from './roster-csv';

/**
 * Review 3 (Worker Setup & Hours, Flow-N6): imports an existing roster from a CSV file the firm
 * exports from its provider or spreadsheet. Each row becomes a real worker on this payroll client
 * with the status Onboarding Pending (PENDING_SETUP) until the provider confirms the worker is
 * ready. Rows are checked before anything is saved, and each saved row is reported back.
 */

type Outcome = { line: number; name: string; ok: boolean; text: string };

export function RosterImport({ id, disabled }: { id: string; disabled?: boolean }) {
  const payroll = usePayrollApi();
  const queryClient = useQueryClient();
  const inputId = useId();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<RosterRow[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const ready = rows.filter((r) => r.body);
  const problems = rows.filter((r) => r.problem);

  const reset = () => {
    setRows([]);
    setFileError(null);
    setOutcomes([]);
    setBusy(null);
  };

  async function read(file: File) {
    reset();
    if (!/\.csv$/i.test(file.name) && file.type !== 'text/csv') {
      setFileError('Choose a CSV file (.csv).');
      return;
    }
    const parsed = rosterRows(parseCsv(await file.text()));
    if (parsed.error) setFileError(parsed.error);
    setRows(parsed.rows);
  }

  async function save() {
    const done: Outcome[] = [];
    for (const [i, r] of ready.entries()) {
      setBusy(`Adding ${i + 1} of ${ready.length}…`);
      try {
        await payroll.addWorker(id, r.body!);
        done.push({ line: r.line, name: r.name, ok: true, text: 'Added: Onboarding Pending' });
      } catch (e) {
        done.push({ line: r.line, name: r.name, ok: false, text: errorMessage(e, PAYROLL_ERRORS) });
      }
    }
    setOutcomes(done);
    setRows([]);
    setBusy(null);
    void queryClient.invalidateQueries({ queryKey: [...PAYROLL_KEY] });
  }

  const template = `data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`;
  const added = outcomes.filter((o) => o.ok).length;

  return (
    <>
      <button
        type="button"
        className={outlined}
        data-testid="import-roster"
        disabled={disabled}
        onClick={() => {
          reset();
          setOpen(true);
        }}
      >
        Import roster
      </button>
      <Modal
        open={open}
        onClose={() => {
          if (!busy) setOpen(false);
        }}
        title="Import a roster"
      >
        <div className="flex flex-col gap-4 text-sm" data-testid="roster-import">
          <p className="text-text">
            Choose a CSV file with one worker per row. Columns: <strong>Name</strong> and{' '}
            <strong>Type</strong> (Full-time, Part-time or Contractor) are required; Pay type, Rate,
            Department, Job title and Start date are optional. Each worker is added as{' '}
            <strong>Onboarding Pending</strong> until the provider confirms they are ready.
          </p>
          <a
            className="self-start font-medium text-link underline"
            href={template}
            download="roster-template.csv"
          >
            Download the template
          </a>
          <label htmlFor={inputId} className="flex flex-col gap-1 font-medium text-heading">
            Roster file (CSV)
            <input
              id={inputId}
              type="file"
              accept=".csv,text/csv"
              disabled={!!busy}
              data-testid="roster-file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void read(file);
                e.target.value = '';
              }}
            />
          </label>
          {fileError ? (
            <p className="text-danger" role="alert">
              {fileError}
            </p>
          ) : null}
          {rows.length ? (
            <div className="flex flex-col gap-2" data-testid="roster-preview">
              <p className="text-heading">
                {ready.length} ready to add
                {problems.length ? `, ${problems.length} need a fix in the file` : ''}.
              </p>
              <ul className="max-h-64 overflow-auto rounded-lg border border-divider">
                {rows.map((r) => (
                  <li
                    key={r.line}
                    className="flex flex-wrap justify-between gap-2 border-b border-divider px-3 py-2 last:border-b-0"
                  >
                    <span className="font-medium text-heading">
                      Row {r.line}: {r.name}
                    </span>
                    <span className={r.problem ? 'text-danger' : 'text-muted'}>
                      {r.problem ?? 'Ready'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {outcomes.length ? (
            <div className="flex flex-col gap-2" data-testid="roster-result" role="status">
              <p className="text-heading">
                {added} of {outcomes.length} added.
              </p>
              <ul className="max-h-64 overflow-auto rounded-lg border border-divider">
                {outcomes.map((o) => (
                  <li
                    key={o.line}
                    className="flex flex-wrap justify-between gap-2 border-b border-divider px-3 py-2 last:border-b-0"
                  >
                    <span className="font-medium text-heading">{o.name}</span>
                    <span className={o.ok ? 'text-success' : 'text-danger'}>{o.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {busy ? (
            <p className="text-muted" role="status">
              {busy}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={!!busy}>
              {outcomes.length ? 'Done' : 'Cancel'}
            </Button>
            {outcomes.length ? null : (
              <Button
                onClick={() => void save()}
                disabled={!!busy || ready.length === 0}
                data-testid="roster-confirm"
              >
                Add {ready.length || ''} {ready.length === 1 ? 'worker' : 'workers'}
              </Button>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}
