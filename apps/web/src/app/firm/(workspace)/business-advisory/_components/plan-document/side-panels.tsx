'use client';

import {
  PLAN_DOC_BODY,
  PLAN_DOC_LIMITS,
  type PlanDoc,
  type PlanDocBox,
  type PlanDocSection,
} from '@firmivra/types';
import { Button, Checkbox, IconButton, Input, Select } from '@firmivra/ui';
import { ArrowDown, ArrowUp, PencilSimple, Plus, Trash } from '@phosphor-icons/react';
import { useState } from 'react';
import { card } from '../ba-shared';
import { blockName } from './blocks';
import {
  addColumn,
  addRow,
  type PlacedBlock,
  placeBlock,
  removeColumn,
  removeRow,
  resizeInShape,
} from './doc-ops';

const inches = (points: number) => String(Math.round((points / 72) * 100) / 100);

/** A length in inches: applied as it is typed, shown as it was taken once the field is left. */
function Inches({
  label,
  points,
  max,
  onChange,
}: {
  label: string;
  points: number;
  max: number;
  onChange: (points: number) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <Input
      label={label}
      type="number"
      min={0}
      max={inches(max)}
      step={0.1}
      value={typed ?? inches(points)}
      onChange={(e) => {
        setTyped(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() && Number.isFinite(n) && n >= 0) onChange(n * 72);
      }}
      onBlur={() => setTyped(null)}
    />
  );
}

/** The chosen text box, table, chart or picture: its place, its size and its own settings. */
export function ObjectPanel({
  block,
  cell,
  onChange,
  onStep,
  onRemove,
  onEditChart,
}: {
  block: PlacedBlock;
  /** The table cell the caret was last in. */
  cell: { row: number; column: number };
  onChange: (next: PlacedBlock, key?: string) => void;
  onStep: (by: -1 | 1) => void;
  onRemove: () => void;
  onEditChart: () => void;
}) {
  const name = blockName(block);
  const row = block.type === 'table' ? Math.min(cell.row, block.rows.length - 1) : 0;
  const column = block.type === 'table' ? Math.min(cell.column, block.columns.length - 1) : 0;
  return (
    <section className={card} aria-label={`The ${name}`} data-testid="object-panel">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-display text-lg font-bold capitalize text-heading">{name}</h2>
        <span className="flex gap-1">
          <IconButton
            icon={ArrowUp}
            weight="bold"
            label={`Move the ${name} up`}
            onClick={() => onStep(-1)}
          />
          <IconButton
            icon={ArrowDown}
            weight="bold"
            label={`Move the ${name} down`}
            onClick={() => onStep(1)}
          />
          <IconButton icon={Trash} tone="danger" label={`Delete the ${name}`} onClick={onRemove} />
        </span>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Inches
          label="Left (in)"
          points={block.x}
          max={PLAN_DOC_BODY.width}
          onChange={(x) => onChange(placeBlock(block, { x }), `x-${block.id}`)}
        />
        <Inches
          label="Width (in)"
          points={block.width}
          max={PLAN_DOC_BODY.width}
          onChange={(width) =>
            onChange(
              block.type === 'picture' ? resizeInShape(block, width) : placeBlock(block, { width }),
              `w-${block.id}`,
            )
          }
        />
        {block.type === 'box' || block.type === 'chart' ? (
          <Inches
            label="Height (in)"
            points={block.height}
            max={PLAN_DOC_BODY.height}
            onChange={(height) => onChange(placeBlock(block, { height }), `h-${block.id}`)}
          />
        ) : null}
      </div>
      <div className="mt-3 flex flex-col gap-3">
        {block.type === 'box' ? (
          <Select
            label="Frame"
            value={block.look}
            options={[
              { value: 'outline', label: 'Outline' },
              { value: 'shaded', label: 'Outline and shade' },
              { value: 'plain', label: 'None' },
            ]}
            onChange={(e) => onChange({ ...block, look: e.target.value as PlanDocBox['look'] })}
          />
        ) : null}
        {block.type === 'chart' ? (
          <Button variant="secondary" onClick={onEditChart}>
            <PencilSimple aria-hidden className="size-4" /> Edit chart data
          </Button>
        ) : null}
        {block.type === 'picture' ? (
          <Input
            label="Description"
            hint="For people who cannot see the picture"
            maxLength={300}
            value={block.alt}
            onChange={(e) => onChange({ ...block, alt: e.target.value }, `alt-${block.id}`)}
          />
        ) : null}
        {block.type === 'table' ? (
          <>
            <Checkbox
              label="First row is the heading"
              checked={block.header}
              onChange={(e) => onChange({ ...block, header: e.target.checked })}
            />
            <p className="text-xs text-muted" data-testid="table-cell-place">
              At row {row + 1}, column {column + 1}:
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="secondary"
                disabled={block.rows.length >= PLAN_DOC_LIMITS.rows}
                onClick={() => onChange(addRow(block, row))}
              >
                Add row
              </Button>
              <Button
                variant="secondary"
                disabled={block.rows.length <= 1}
                onClick={() => onChange(removeRow(block, row))}
              >
                Delete row
              </Button>
              <Button
                variant="secondary"
                disabled={addColumn(block, column) === block}
                onClick={() => onChange(addColumn(block, column))}
              >
                Add column
              </Button>
              <Button
                variant="secondary"
                disabled={block.columns.length <= 1}
                onClick={() => onChange(removeColumn(block, column))}
              >
                Delete column
              </Button>
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}

export const sectionName = (s: PlanDocSection, i: number) => s.title.trim() || `Section ${i + 1}`;

/** The document's sections in order: go to one, move it, start it on a new page. */
export function SectionsPanel({
  doc,
  pageOf,
  canEdit,
  onGo,
  onMove,
  onNewPage,
  onRemove,
  onAdd,
}: {
  doc: PlanDoc;
  pageOf: Record<string, number>;
  canEdit: boolean;
  onGo: (id: string) => void;
  onMove: (id: string, by: -1 | 1) => void;
  onNewPage: (id: string, newPage: boolean) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
}) {
  return (
    <section className={card} aria-label="Sections" data-testid="sections-panel">
      <h2 className="mb-2 font-display text-lg font-bold text-heading">Sections</h2>
      {doc.sections.length === 0 ? (
        <p className="mb-3 text-sm text-muted">No sections yet.</p>
      ) : (
        <ol className="mb-3 flex flex-col divide-y divide-divider">
          {doc.sections.map((s, i) => {
            const name = sectionName(s, i);
            return (
              <li key={s.id} className="flex flex-col gap-1 py-2">
                <button
                  type="button"
                  onClick={() => onGo(s.id)}
                  className="flex items-baseline justify-between gap-2 text-left text-sm font-medium text-link hover:underline"
                >
                  <span className="min-w-0 wrap-anywhere">{name}</span>
                  <span className="shrink-0 text-xs font-normal text-muted">
                    {pageOf[s.id] ? `Page ${pageOf[s.id]}` : ''}
                  </span>
                </button>
                {canEdit ? (
                  <span className="flex items-center justify-between gap-2">
                    <Checkbox
                      label="Starts a new page"
                      aria-label={`${name} starts a new page`}
                      checked={s.newPage}
                      onChange={(e) => onNewPage(s.id, e.target.checked)}
                    />
                    <span className="flex gap-1">
                      <IconButton
                        icon={ArrowUp}
                        weight="bold"
                        label={`Move ${name} up`}
                        disabled={i === 0}
                        onClick={() => onMove(s.id, -1)}
                      />
                      <IconButton
                        icon={ArrowDown}
                        weight="bold"
                        label={`Move ${name} down`}
                        disabled={i === doc.sections.length - 1}
                        onClick={() => onMove(s.id, 1)}
                      />
                      <IconButton
                        icon={Trash}
                        tone="danger"
                        label={`Delete ${name}`}
                        onClick={() => onRemove(s.id)}
                      />
                    </span>
                  </span>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
      {canEdit ? (
        <Button
          variant="outline"
          className="w-full"
          disabled={doc.sections.length >= PLAN_DOC_LIMITS.sections}
          onClick={onAdd}
        >
          <Plus aria-hidden weight="bold" className="size-4" /> Add section
        </Button>
      ) : null}
    </section>
  );
}
