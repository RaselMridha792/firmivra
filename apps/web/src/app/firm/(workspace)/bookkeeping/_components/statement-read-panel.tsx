'use client';

import type { BookkeepingReconciliation, StatementReadLine } from '@firmivra/types';
import { Badge, Callout, Table, type Column } from '@firmivra/ui';
import { CheckCircle, FileMagnifyingGlass, Warning, X } from '@phosphor-icons/react';
import Link from 'next/link';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import type { useAct } from './bookkeeping-actions';
import {
  BK_ERRORS,
  card,
  dayText,
  money,
  outlined,
  primary,
  quiet,
  subtle,
} from './bookkeeping-shared';
import {
  OUTCOME_TEXT,
  checkText,
  figureRows,
  figuresBody,
  isCleared,
  lineCounts,
  toClear,
  type FigureRow,
} from './statement-read';

const signed = (c: number) => (c > 0 ? `+${money(c)}` : c < 0 ? `−${money(-c)}` : money(0));
const valueText = (row: FigureRow, v: string | number) =>
  row.kind === 'date' ? dayText(String(v)) : money(Number(v));

/**
 * Bookkeeping Review 3 (Flow-N12, Octavia): the Statement Check. The attached statement PDF is
 * read and its dates, balances and lines are shown next to the reconciliation and its ledger
 * lines, each with the page it came from. Nothing is saved by reading: staff choose "Use These
 * Figures" (the reconciliation's own save) or "Mark Matched Lines Cleared" (its lines). Lines not
 * in the ledger are listed for staff to add in Transactions; reading never creates transactions.
 */
export function StatementReadPanel({
  r,
  bookkeepingClientId,
  editable,
  act,
  cleared,
  onClose,
}: {
  r: BookkeepingReconciliation;
  bookkeepingClientId: string | undefined;
  editable: boolean;
  act: ReturnType<typeof useAct>;
  /** The ledger lines cleared in this reconciliation now, when the screen has them. */
  cleared?: ReadonlySet<string>;
  onClose: () => void;
}) {
  // Read once per statement: outside BK_KEY, so the screen's own changes (a line ticked, the
  // figures saved) never read the PDF again. The figures and cleared lines beside it are live.
  const q = useApiQuery(['bookkeeping-statement-read', r.id, r.statementDocumentId], () =>
    api.bookkeeping.readStatement(r.id),
  );
  const read = q.data;
  const transactions = bookkeepingClientId
    ? `/bookkeeping/clients/${bookkeepingClientId}?tab=transactions`
    : null;

  const header = (
    <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="font-display text-lg font-bold text-heading">Statement Check</h2>
        <p className="text-xs text-muted wrap-anywhere">
          {read
            ? `Read from ${read.fileName}${read.pages ? ` · ${read.pages} ${read.pages === 1 ? 'page' : 'pages'}` : ''}. Nothing is saved until you choose below.`
            : 'Reading the attached statement. Nothing is saved until you choose.'}
        </p>
      </div>
      <button type="button" className={subtle} onClick={onClose}>
        <X aria-hidden weight="bold" className="size-4" />
        Close Check
      </button>
    </div>
  );

  if (q.isPending)
    return (
      <section className={card} aria-label="Statement check" data-testid="statement-read">
        {header}
        <p className={quiet} role="status">
          Reading the statement…
        </p>
      </section>
    );
  if (q.isError || !read)
    return (
      <section className={card} aria-label="Statement check" data-testid="statement-read">
        {header}
        <p role="alert" className="text-sm text-danger">
          {errorMessage(q.error, BK_ERRORS)}
        </p>
      </section>
    );
  if (read.outcome !== 'READ')
    return (
      <section className={card} aria-label="Statement check" data-testid="statement-read">
        {header}
        <div data-testid="statement-read-outcome">
          <Callout icon={FileMagnifyingGlass} surface="warning" tone="amber" iconStyle="tile">
            {OUTCOME_TEXT[read.outcome]}
          </Callout>
        </div>
      </section>
    );

  const rows = figureRows(read, r);
  const body = figuresBody(rows);
  const counts = lineCounts(read);
  const clearIds = toClear(read, cleared);
  const check = checkText(read, money);

  const columns: Column<StatementReadLine>[] = [
    { id: 'date', label: 'Date', className: 'whitespace-nowrap', cell: (l) => dayText(l.date) },
    {
      id: 'description',
      label: 'On the statement',
      cell: (l) => (
        <span className="flex flex-col">
          <span className="font-medium text-heading">{l.description}</span>
          <span className="text-xs text-muted">Page {l.source.page}</span>
        </span>
      ),
    },
    {
      id: 'amount',
      label: 'Amount',
      className: 'whitespace-nowrap text-right',
      cell: (l) => (
        <span className="flex flex-col items-end">
          <span className={l.effectCents >= 0 ? 'text-success' : 'text-heading'}>
            {signed(l.effectCents)}
          </span>
          {l.signKnown ? null : <span className="text-xs text-muted">Sign not shown</span>}
        </span>
      ),
    },
    {
      id: 'ledger',
      label: 'In the ledger',
      cell: (l) =>
        !read.fromLedger ? (
          '—'
        ) : l.transactionId ? (
          <Badge tone="success">{isCleared(l, cleared) ? 'Matched · Cleared' : 'Matched'}</Badge>
        ) : (
          <Badge tone="danger">Not in the ledger</Badge>
        ),
    },
  ];

  return (
    <section className={card} aria-label="Statement check" data-testid="statement-read">
      {header}
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <div className="min-w-0" data-testid="statement-read-figures">
          <h3 className="mb-2 text-sm font-semibold text-heading">Statement Figures</h3>
          <table className="w-full text-sm">
            <caption className="sr-only">
              The statement&apos;s figures next to this reconciliation&apos;s
            </caption>
            <thead>
              <tr className="text-left text-xs text-muted">
                <th scope="col" className="py-1 pr-3 font-medium">
                  Figure
                </th>
                <th scope="col" className="py-1 pr-3 font-medium">
                  On the statement
                </th>
                <th scope="col" className="whitespace-nowrap py-1 font-medium">
                  In this reconciliation
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-t border-border align-top">
                  <th
                    scope="row"
                    className="whitespace-nowrap py-2 pr-3 text-left font-medium text-heading"
                  >
                    {row.label}
                  </th>
                  <td className="py-2 pr-3">
                    {row.found ? (
                      <span className="flex flex-col">
                        <span
                          className={row.differs ? 'font-semibold text-warning' : 'text-heading'}
                        >
                          {valueText(row, row.found.value)}
                        </span>
                        <span className="text-xs text-muted wrap-anywhere">
                          Page {row.found.source.page}: “{row.found.source.text}”
                        </span>
                      </span>
                    ) : (
                      <span className="text-muted">Not found</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap py-2 text-heading">
                    {valueText(row, row.current)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {editable ? (
            <button
              type="button"
              className={`${primary} mt-3`}
              disabled={!body}
              title={body ? undefined : 'The reconciliation already has the statement’s figures'}
              onClick={() =>
                body
                  ? void act(
                      () => api.bookkeeping.saveReconciliation(r.id, body),
                      'Statement figures saved.',
                    )
                  : undefined
              }
            >
              Use These Figures
            </button>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-3" data-testid="statement-read-summary">
          <h3 className="text-sm font-semibold text-heading">Lines</h3>
          <ul className="grid grid-cols-2 gap-2 text-sm">
            <Count label="Read from the statement" value={counts.read} />
            <Count label="Matched in the ledger" value={counts.matched} tone="text-success" />
            <Count
              label="Not in the ledger"
              value={counts.missing}
              tone={counts.missing ? 'text-danger' : undefined}
            />
            <Count
              label="In the ledger only"
              value={counts.ledgerOnly}
              tone={counts.ledgerOnly ? 'text-warning' : undefined}
            />
          </ul>
          {check ? (
            <p
              data-testid="statement-read-check"
              className={`flex items-start gap-2 rounded-lg p-3 text-sm text-heading ${check.tone === 'success' ? 'bg-success-soft' : 'bg-warning-soft'}`}
            >
              {check.tone === 'success' ? (
                <CheckCircle
                  aria-hidden
                  weight="fill"
                  className="mt-0.5 size-4 shrink-0 text-success"
                />
              ) : (
                <Warning
                  aria-hidden
                  weight="fill"
                  className="mt-0.5 size-4 shrink-0 text-warning"
                />
              )}
              {check.text}
            </p>
          ) : null}
          {!read.fromLedger ? (
            <p className="text-sm text-muted">
              This account has no ledger lines, so nothing is matched. Enter the cleared balance
              under Statement.
            </p>
          ) : null}
          {editable && clearIds.length ? (
            <button
              type="button"
              className={`${outlined} self-start`}
              onClick={() =>
                void act(
                  () =>
                    api.bookkeeping.clearReconciliationItems(r.id, {
                      transactionIds: clearIds,
                      cleared: true,
                    }),
                  'Matched lines marked cleared.',
                )
              }
            >
              Mark {clearIds.length} Matched {clearIds.length === 1 ? 'Line' : 'Lines'} Cleared
            </button>
          ) : null}
          {counts.missing && transactions ? (
            <p className="text-sm text-text">
              Lines not in the ledger are not added for you. Enter them in the client&apos;s
              accounting software: the next sync brings them to{' '}
              <Link href={transactions} className="font-medium text-link hover:underline">
                Transactions
              </Link>
              .
            </p>
          ) : null}
        </div>
      </div>

      <div className="mt-4" data-testid="statement-read-lines">
        <Table
          rows={read.lines}
          columns={columns}
          rowKey={(l) => `${l.source.page}-${l.date}-${l.source.text}`}
          caption="Lines read from the statement"
          dense
          noun="lines"
          pageSize={25}
          keepHeaderWhenEmpty
          emptyTitle="No lines found"
          emptyText="No transaction lines were recognised on this statement. Check it by hand."
        />
        {read.linesTruncated ? (
          <p className="mt-2 text-xs text-muted">Showing the first 500 lines of the statement.</p>
        ) : null}
      </div>

      {read.ledgerOnly.length ? (
        <div className="mt-4" data-testid="statement-read-ledger-only">
          <h3 className="mb-1 text-sm font-semibold text-heading">
            In the Ledger, Not on the Statement
          </h3>
          <p className="mb-2 text-xs text-muted">
            Dated within the statement but not printed on it: check them before clearing.
          </p>
          <ul className="flex flex-col gap-2 text-sm">
            {read.ledgerOnly.map((t) => (
              <li key={t.transactionId} className="flex items-start gap-2">
                <Warning
                  aria-hidden
                  weight="fill"
                  className="mt-0.5 size-4 shrink-0 text-warning"
                />
                <span>
                  <span className="font-medium text-heading">{t.description}</span>
                  <span className="block text-xs text-muted">
                    {dayText(t.date)} · {signed(t.effectCents)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function Count({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <li className="rounded-lg bg-canvas p-3">
      <p className="text-xs text-muted">{label}</p>
      <p className={`font-display text-xl font-bold ${tone ?? 'text-heading'}`}>{value}</p>
    </li>
  );
}
