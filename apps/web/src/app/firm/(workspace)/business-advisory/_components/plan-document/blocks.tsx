'use client';

import {
  type ChartColor,
  chartShapes,
  PLAN_DOC_CELL,
  PLAN_DOC_LIMITS,
  PLAN_DOC_OBJECT_GAP,
  type PlanDocChart,
  type PlanDocParagraph,
  type PlanDocTable,
} from '@firmivra/types';
import { ArrowsOutCardinal } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useMemo,
  useRef,
} from 'react';
import { api } from '../../../../../../lib/api';
import { BA_KEY } from '../ba-shared';
import {
  isPlaced,
  type PlacedBlock,
  placeBlock,
  resizeColumn,
  resizeInShape,
  setCell,
} from './doc-ops';
import { type ActiveText, CellText, RichText } from './rich-text';

const pt = (n: number) => `${n}pt`;
/** Screen pixels to points on the page. */
export const toPoints = (px: number, scale: number) => (px * 0.75) / scale;

/** Follows the pointer from a press to its release, in points. */
export function Handle({
  scale,
  label,
  className,
  style,
  onStart,
  onDrag,
  onDrop,
  children,
}: {
  scale: number;
  label: string;
  className: string;
  style?: CSSProperties;
  onStart?: () => void;
  onDrag: (dx: number, clientY: number) => void;
  onDrop?: (dx: number, clientY: number) => void;
  children?: ReactNode;
}) {
  const fromRef = useRef<number | null>(null);
  const delta = (e: ReactPointerEvent) => toPoints(e.clientX - (fromRef.current ?? 0), scale);
  return (
    <div
      title={label}
      aria-hidden
      className={`touch-none select-none ${className}`}
      style={style}
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        fromRef.current = e.clientX;
        onStart?.();
      }}
      onPointerMove={(e) => {
        if (fromRef.current !== null) onDrag(delta(e), e.clientY);
      }}
      onPointerUp={(e) => {
        if (fromRef.current === null) return;
        const dx = delta(e);
        fromRef.current = null;
        onDrop?.(dx, e.clientY);
      }}
      onPointerCancel={() => {
        fromRef.current = null;
        onDrop?.(NaN, 0);
      }}
    >
      {children}
    </div>
  );
}

// ---------- Charts ----------

const FILL: Record<ChartColor, string> = {
  0: 'fill-action',
  1: 'fill-chart-green',
  2: 'fill-purple',
  3: 'fill-chart-red',
  4: 'fill-chart-grey',
  grid: 'fill-divider',
  axis: 'fill-muted',
};
const STROKE: Record<ChartColor, string> = {
  0: 'stroke-action',
  1: 'stroke-chart-green',
  2: 'stroke-purple',
  3: 'stroke-chart-red',
  4: 'stroke-chart-grey',
  grid: 'stroke-divider',
  axis: 'stroke-muted',
};

/** The chart exactly as the PDF draws it (chartShapes); each mark says its value on hover. */
/** `fit`: no wider than what holds it (the dialog's preview); on the page it keeps its own size. */
export function ChartView({ chart, fit = false }: { chart: PlanDocChart; fit?: boolean }) {
  const shapes = useMemo(() => chartShapes(chart), [chart]);
  const values = chart.series
    .map((s) => chart.labels.map((l, i) => `${l || `Value ${i + 1}`} ${s.values[i]}`).join(', '))
    .join('; ');
  return (
    <svg
      viewBox={`0 0 ${chart.width} ${chart.height}`}
      style={{
        width: pt(chart.width),
        ...(fit ? { maxWidth: '100%', height: 'auto' } : { height: pt(chart.height) }),
      }}
      role="img"
      aria-label={`${chart.title || 'Chart'}: ${values}`}
      className="block"
    >
      {shapes.map((s, i) => {
        if (s.k === 'line')
          return (
            <line
              key={i}
              x1={s.x1}
              x2={s.x2}
              y1={s.y1}
              y2={s.y2}
              strokeWidth={s.w}
              className={STROKE[s.color]}
            />
          );
        if (s.k === 'text')
          return (
            <text
              key={i}
              x={s.x}
              y={s.y}
              fontSize={s.size}
              textAnchor={s.anchor}
              className={s.strong ? 'fill-heading font-bold' : 'fill-muted'}
            >
              {s.text}
            </text>
          );
        const tip = <title>{s.tip}</title>;
        if (s.k === 'rect')
          return (
            <rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} className={FILL[s.color]}>
              {tip}
            </rect>
          );
        if (s.k === 'dot')
          return (
            <circle key={i} cx={s.x} cy={s.y} r={s.r} className={FILL[s.color]}>
              {tip}
            </circle>
          );
        return (
          <path key={i} d={s.d} className={`${FILL[s.color]} stroke-surface`} strokeWidth={1}>
            {tip}
          </path>
        );
      })}
    </svg>
  );
}

// ---------- Pictures ----------

function dataUrl(type: string, bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK)
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return `data:${type};base64,${btoa(binary)}`;
}

/** The picture's file: the one just chosen, or the saved one from the API. */
export function PictureView({
  planId,
  pictureId,
  alt,
  local,
}: {
  planId: string;
  pictureId: string;
  alt: string;
  local: string | undefined;
}) {
  const file = useQuery({
    queryKey: [...BA_KEY, 'plan-picture', planId, pictureId],
    queryFn: () => api.advisory.planDocPicture(planId, pictureId),
    enabled: local === undefined,
    staleTime: Infinity,
  });
  const url = useMemo(
    () => local ?? (file.data ? dataUrl(file.data.type, file.data.bytes) : undefined),
    [local, file.data],
  );
  return url ? (
    // The firm's own picture file, already in the page (no next/image for a data URL).
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={alt || 'Picture without a description'} className="block size-full" />
  ) : (
    <span className="flex size-full items-center justify-center bg-subtle text-xs text-muted">
      {file.isError ? 'The picture could not be loaded.' : 'Loading…'}
    </span>
  );
}

// ---------- A table ----------

function TableView({
  table,
  editable,
  scale,
  onChange,
  onCell,
}: {
  table: PlanDocTable;
  editable: boolean;
  scale: number;
  onChange: (table: PlanDocTable, key: string) => void;
  onCell: (row: number, column: number) => void;
}) {
  const startRef = useRef(table);
  const c = PLAN_DOC_CELL;
  const ends = table.columns.map((_, i) =>
    table.columns.slice(0, i + 1).reduce((n, w) => n + w, 0),
  );
  return (
    <div role="table" aria-label="Table" className="relative">
      {table.rows.map((row, r) => (
        <div
          key={r}
          role="row"
          data-unit=""
          data-gap={r === 0 ? PLAN_DOC_OBJECT_GAP : 0}
          {...(r === 0 ? { 'data-first': '' } : {})}
          {...(table.header && r === 0 ? { 'data-keep': '' } : {})}
          className={`flex ${table.header && r === 0 ? 'bg-subtle font-bold text-heading' : 'text-text'}`}
        >
          {row.map((text, i) => (
            <div
              key={i}
              role={table.header && r === 0 ? 'columnheader' : 'cell'}
              style={{
                width: pt(table.columns[i]! * table.width),
                padding: `${c.padY}pt ${c.padX}pt`,
                fontSize: pt(c.size),
                lineHeight: pt(c.line),
              }}
              className="shrink-0 outline -outline-offset-1 outline-border"
            >
              <CellText
                text={text}
                editable={editable}
                label={`Row ${r + 1}, column ${i + 1}`}
                maxLength={PLAN_DOC_LIMITS.cellChars}
                onFocus={() => onCell(r, i)}
                onChange={(t) => onChange(setCell(table, r, i, t), `cell-${table.id}-${r}-${i}`)}
              />
            </div>
          ))}
        </div>
      ))}
      {editable
        ? ends.slice(0, -1).map((end, i) => (
            <Handle
              key={i}
              scale={scale}
              label={`Drag to change the width of column ${i + 1}`}
              className="absolute inset-y-0 z-10 w-2 -translate-x-1/2 cursor-col-resize hover:bg-action/30"
              style={{ left: pt(end * table.width) }}
              onStart={() => {
                startRef.current = table;
              }}
              onDrag={(dx) => {
                // The place under the pointer comes from the widths at the start of the drag.
                const { columns } = resizeColumn(startRef.current, i, dx);
                onChange({ ...table, columns }, `column-${table.id}`);
              }}
            />
          ))
        : null}
    </div>
  );
}

// ---------- A text box, table, chart or picture in its place ----------

const NAME = { box: 'text box', table: 'table', chart: 'chart', picture: 'picture' } as const;
export const blockName = (b: PlacedBlock) => NAME[b.type];

export function PlacedView({
  block,
  planId,
  local,
  editable,
  selected,
  scale,
  onSelect,
  onChange,
  onText,
  onActive,
  onCell,
  onCarry,
  onDropAt,
}: {
  block: PlacedBlock;
  planId: string;
  local: string | undefined;
  editable: boolean;
  selected: boolean;
  scale: number;
  onSelect: () => void;
  onChange: (next: PlacedBlock, key: string) => void;
  onText: (blockId: string, paragraphs: PlanDocParagraph[]) => void;
  onActive: (active: ActiveText) => void;
  onCell: (row: number, column: number) => void;
  /** Being carried over the page: where it would land. */
  onCarry: (clientY: number) => void;
  onDropAt: (dx: number, clientY: number) => void;
}) {
  const startRef = useRef(block);
  const unit = block.type === 'table' ? {} : { 'data-unit': '', 'data-gap': PLAN_DOC_OBJECT_GAP };
  const frame = selected
    ? 'outline outline-2 outline-focus'
    : editable
      ? 'hover:outline hover:outline-dashed hover:outline-border'
      : '';
  const look =
    block.type === 'box' && block.look !== 'plain'
      ? `ring-1 ring-inset ring-border ${block.look === 'shaded' ? 'bg-subtle' : ''}`
      : '';
  return (
    <div
      data-block={block.id}
      data-testid={`doc-${block.type}`}
      {...unit}
      className={`group relative flow-root ${look} ${frame}`}
      style={{
        marginLeft: pt(block.x),
        width: pt(block.width),
        ...(block.type === 'box'
          ? { minHeight: pt(block.height) }
          : block.type === 'table'
            ? {}
            : { height: pt(block.height) }),
      }}
      onPointerDown={editable ? onSelect : undefined}
    >
      {block.type === 'box' ? (
        <RichText
          box
          blockId={block.id}
          paragraphs={block.paragraphs}
          editable={editable}
          label="Text box"
          onChange={onText}
          onActive={onActive}
        />
      ) : block.type === 'table' ? (
        <TableView
          table={block}
          editable={editable}
          scale={scale}
          onChange={onChange}
          onCell={(r, c) => {
            onSelect();
            onCell(r, c);
          }}
        />
      ) : block.type === 'chart' ? (
        <ChartView chart={block} />
      ) : (
        <PictureView planId={planId} pictureId={block.pictureId} alt={block.alt} local={local} />
      )}
      {editable ? (
        <>
          {block.type === 'chart' || block.type === 'picture' ? (
            <button
              type="button"
              aria-label={`Select the ${blockName(block)}`}
              aria-pressed={selected}
              onClick={onSelect}
              className="absolute inset-0"
            />
          ) : null}
          <Handle
            scale={scale}
            label={`Drag to move the ${blockName(block)}`}
            className={`absolute -left-4 -top-4 z-10 flex size-8 cursor-move items-center justify-center rounded-pill bg-action text-on-action shadow-md ${selected ? '' : 'opacity-0 group-hover:opacity-100'}`}
            onStart={() => {
              startRef.current = block;
              onSelect();
            }}
            onDrag={(dx, y) => {
              if (startRef.current.type === block.type)
                onChange(placeBlock(block, { x: startRef.current.x + dx }), `move-${block.id}`);
              onCarry(y);
            }}
            onDrop={onDropAt}
          >
            <ArrowsOutCardinal aria-hidden weight="bold" className="size-4" />
          </Handle>
          {selected ? (
            <SizeHandle
              block={block}
              scale={scale}
              onChange={(next) => onChange(next, `size-${block.id}`)}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** The corner that resizes: a picture keeps its shape, a table changes its width only. */
function SizeHandle({
  block,
  scale,
  onChange,
}: {
  block: PlacedBlock;
  scale: number;
  onChange: (next: PlacedBlock) => void;
}) {
  const startRef = useRef({ block, y: 0 });
  return (
    <Handle
      scale={scale}
      label={`Drag to resize the ${blockName(block)}`}
      className={`absolute -bottom-2 -right-2 z-10 size-4 rounded-sm bg-action shadow-md ${block.type === 'table' ? 'cursor-ew-resize' : 'cursor-nwse-resize'}`}
      onStart={() => {
        startRef.current = { block, y: NaN };
      }}
      onDrag={(dx, clientY) => {
        const from = startRef.current;
        if (Number.isNaN(from.y)) from.y = clientY;
        const start = from.block;
        if (!isPlaced(start)) return;
        const width = start.width + dx;
        if (start.type === 'picture') onChange(resizeInShape(start, width));
        else if (start.type === 'table') onChange(placeBlock(start, { width }));
        else
          onChange(
            placeBlock(start, { width, height: start.height + toPoints(clientY - from.y, scale) }),
          );
      }}
    />
  );
}
