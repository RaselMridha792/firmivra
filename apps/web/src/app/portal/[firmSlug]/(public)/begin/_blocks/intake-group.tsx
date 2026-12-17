'use client';

import {
  type IntakeGroupField,
  type IntakeScalarField,
  intakeRowConditionHolds,
  intakeRowConditionReadsForm,
  US_STATES,
} from '@firmivra/types';
import { Button } from '@firmivra/ui';
import { ChevronDown, Info, Plus, Trash2 } from 'lucide-react';
import { useEffect } from 'react';
import { type Fill, ScalarInput } from './intake-fields';
import type { RowsLook } from './intake-layout';
import { FieldRows } from './intake-rows';
import {
  emptyRow,
  issueKey,
  rowsForStates,
  type ScreenRow,
  type ScreenScalar,
} from './intake-values';

/**
 * A group field: repeating rows of the same fields ("Dependent 1", "+ Add Another Dependent").
 * A row's field can depend on another field in the same row, or on an earlier answer of the form
 * (showIf; Intake guide A QT-02.2). A group with `rowsFrom` has one row per state chosen earlier
 * (QT-02.4): the state is the row's title, never typed again, and rows are not added or removed here.
 */
export function GroupInput({
  field,
  rows,
  onChange,
  errors,
  fill,
  look,
  earlier = {},
}: {
  field: IntakeGroupField;
  rows: ScreenRow[];
  onChange: (rows: ScreenRow[]) => void;
  errors: Readonly<Record<string, string>>;
  fill: Fill;
  /** The rows its mockup draws a row's fields in; the group's own label is then left out. */
  look?: RowsLook | undefined;
  /** The shown answers of the rest of the form, which a row's condition can read. */
  earlier?: Readonly<Record<string, unknown>>;
}) {
  const fromKey = field.rowsFrom?.key;
  const shows = (sub: IntakeScalarField, row: ScreenRow) =>
    sub.key !== fromKey && intakeRowConditionHolds(field, sub, row, earlier);
  // A table's column the form's earlier answers hide is left out for every row.
  const columns = field.fields.filter(
    (sub) =>
      sub.key !== fromKey &&
      (!intakeRowConditionReadsForm(field, sub) ||
        intakeRowConditionHolds(field, sub, {}, earlier)),
  );
  const item = fill(field.itemLabel);
  const setCell = (index: number, key: string, v: ScreenScalar) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, [key]: v } : row)));
  const groupError = errors[issueKey([field.key])];
  const cellError = (index: number, key: string) => errors[issueKey([field.key, index, key])];
  // Intake guide A AT-04.1: a row's own problem (the same person entered twice), on a line of its
  // own at the top of the row.
  const rowError = (index: number) => errors[issueKey([field.key, index])];
  // A required group opens with its first row, as its mockup shows it ("Dependent 1").
  const needsRow = look !== undefined && field.required && !fromKey && rows.length === 0;
  const bare = look?.bare === true && rows.length === 1;
  useEffect(() => {
    if (needsRow) onChange([emptyRow(field.fields)]);
  }, [needsRow, onChange, field.fields]);
  // QT-02.4: the rows follow the states chosen earlier (a row kept per state, its amounts with it).
  // `earlier` is a new object each render, so this runs each render: it changes the rows only
  // when they no longer match the states.
  useEffect(() => {
    if (!fromKey) return;
    const synced = rowsForStates(field, rows, earlier);
    if (synced.length !== rows.length || synced.some((row, i) => row !== rows[i])) onChange(synced);
  }, [fromKey, rows, onChange, field, earlier]);
  const canEdit = !fromKey;
  const rowTitle = (row: ScreenRow, index: number) => {
    if (!fromKey) return `${item} ${index + 1}`;
    const code = row[fromKey];
    return typeof code === 'string'
      ? ((US_STATES as Readonly<Record<string, string>>)[code] ?? code)
      : `${item} ${index + 1}`;
  };
  if (look?.table) {
    return (
      <div className="min-w-0 space-y-2" data-group={field.key} data-rows={rows.length}>
        {/* With a help line the table has its own heading and note (Business Assets). */}
        {field.help ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <p className="font-display text-lg font-bold text-heading">{fill(field.label)}</p>
            <p className="flex min-w-48 flex-1 items-start gap-2 rounded-control bg-folder-surface px-2 py-1 text-sm">
              <Info aria-hidden="true" className="size-5 shrink-0 fill-action text-surface" />
              {fill(field.help)}
            </p>
          </div>
        ) : (
          <p className="sr-only">{fill(field.label)}</p>
        )}
        <div className="relative overflow-x-auto rounded-control border border-folder-border">
          <table
            data-intake-table
            className="w-full min-w-xl border-collapse text-left text-sm lg:min-w-0"
          >
            <thead className="bg-folder-surface text-heading">
              <tr>
                {columns.map((sub) => (
                  <th key={sub.key} scope="col" className="px-2 py-1 font-semibold">
                    {fill(sub.label)}
                    {sub.required ? '\u00a0*' : ''}
                  </th>
                ))}
                <th scope="col" className="w-8">
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr
                  key={row.id}
                  data-testid={`${field.key}-${index + 1}`}
                  className="border-t border-folder-border"
                >
                  {columns.map((sub) => (
                    <td
                      key={sub.key}
                      data-label={fill(sub.label)}
                      className="px-1 py-1 align-middle"
                    >
                      {shows(sub, row) && (
                        <ScalarInput
                          field={sub}
                          name={`${field.key}-${row.id}-${sub.key}`}
                          value={row[sub.key] ?? null}
                          onChange={(v) => setCell(index, sub.key, v)}
                          error={cellError(index, sub.key)}
                          fill={fill}
                          look={{ quiet: true, ...(sub.type === 'yesNo' ? { row: true } : {}) }}
                        />
                      )}
                    </td>
                  ))}
                  <td className="px-1">
                    {canEdit && rows.length > field.minItems && (
                      <Button
                        variant="ghost"
                        aria-label={`Remove ${item.toLowerCase()} ${index + 1}`}
                        onClick={() => onChange(rows.filter((_, i) => i !== index))}
                        className="min-h-7 px-1! py-1!"
                      >
                        <Trash2 aria-hidden="true" className="size-4" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {groupError && <p className="text-sm text-danger">{groupError}</p>}
        {rows.map((row, index) =>
          rowError(index) ? (
            <p
              key={row.id}
              role="alert"
              className="text-sm text-danger"
              data-testid="group-row-error"
            >
              {rowTitle(row, index)}: {rowError(index)}
            </p>
          ) : null,
        )}
        {canEdit && rows.length < field.maxItems && field.addPrompt && (
          <AddPrompt text={fill(field.addPrompt)} />
        )}
        {canEdit && rows.length < field.maxItems && (
          <Button
            variant="outline"
            onClick={() => onChange([...rows, emptyRow(field.fields)])}
            className="w-full border-heading! text-sm! text-heading! sm:min-h-8"
          >
            <Plus aria-hidden="true" className="size-4" />
            {fill(field.addLabel)}
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className="min-w-0 space-y-2" data-group={field.key} data-rows={rows.length}>
      <p className={look ? 'sr-only' : 'text-sm font-medium text-firm-primary'}>
        {fill(field.label)}
        {field.required ? ' *' : ''}
      </p>
      {field.help && <p className="text-sm text-muted">{fill(field.help)}</p>}
      {rows.map((row, index) => (
        <details
          key={row.id}
          open
          data-testid={`${field.key}-${index + 1}`}
          className={bare ? '' : 'rounded-control border border-folder-border'}
        >
          <summary
            className={`flex cursor-pointer items-center gap-2 rounded-t-control bg-folder-surface px-2 py-1 text-sm font-semibold text-heading ${bare ? 'sr-only' : ''}`}
          >
            <ChevronDown aria-hidden="true" className="size-4" />
            {rowTitle(row, index)}
            {canEdit && rows.length > field.minItems && (
              <Button
                variant="ghost"
                aria-label={`Remove ${item.toLowerCase()} ${index + 1}`}
                onClick={(event) => {
                  event.preventDefault();
                  onChange(rows.filter((_, i) => i !== index));
                }}
                className="ml-auto min-h-7 px-1! py-1!"
              >
                <Trash2 aria-hidden="true" className="size-4" />
              </Button>
            )}
          </summary>
          {rowError(index) && (
            <p
              role="alert"
              className={`text-sm text-danger ${bare ? '' : 'px-2 pt-2'}`}
              data-testid="group-row-error"
            >
              {rowError(index)}
            </p>
          )}
          {look ? (
            <div className={bare ? '' : 'p-2'}>
              <FieldRows
                fields={field.fields.filter((sub) => shows(sub, row))}
                look={look}
                render={(sub, fieldLook) => (
                  <ScalarInput
                    // A group's fields are all scalar (IntakeGroupField).
                    field={sub as IntakeScalarField}
                    name={`${field.key}-${row.id}-${sub.key}`}
                    value={row[sub.key] ?? null}
                    onChange={(v) => setCell(index, sub.key, v)}
                    error={cellError(index, sub.key)}
                    fill={fill}
                    look={fieldLook}
                  />
                )}
              />
            </div>
          ) : (
            <div className="grid gap-2 p-2 sm:grid-cols-2">
              {field.fields
                .filter((sub) => shows(sub, row))
                .map((sub) => (
                  <div
                    key={sub.key}
                    className={
                      sub.type === 'textarea' || sub.type === 'checkboxes' ? 'sm:col-span-2' : ''
                    }
                  >
                    <ScalarInput
                      field={sub}
                      name={`${field.key}-${row.id}-${sub.key}`}
                      value={row[sub.key] ?? null}
                      onChange={(v) => setCell(index, sub.key, v)}
                      error={cellError(index, sub.key)}
                      fill={fill}
                    />
                  </div>
                ))}
            </div>
          )}
        </details>
      ))}
      {groupError && <p className="text-sm text-danger">{groupError}</p>}
      {canEdit && rows.length < field.maxItems && field.addPrompt && (
        <AddPrompt text={fill(field.addPrompt)} />
      )}
      {canEdit && rows.length < field.maxItems && (
        <div className={look?.bare ? 'flex justify-end' : ''}>
          <Button
            variant="outline"
            onClick={() => onChange([...rows, emptyRow(field.fields)])}
            className={`w-full border-dashed text-sm! sm:min-h-7 ${look?.bare ? 'sm:w-1/3' : ''}`}
          >
            <Plus aria-hidden="true" className="size-4" />
            {fill(field.addLabel)}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Intake guide A AT-04.1: the question above the add button ("Do you have any other dependents..."). */
function AddPrompt({ text }: { text: string }) {
  return (
    <p className="text-sm font-medium text-heading" data-testid="group-add-prompt">
      {text}
    </p>
  );
}
