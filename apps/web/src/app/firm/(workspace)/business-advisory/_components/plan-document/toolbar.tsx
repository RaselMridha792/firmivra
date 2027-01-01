'use client';

import type { PlanDocAlign, PlanDocParagraphStyle } from '@firmivra/types';
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ChartBar,
  type Icon,
  ImageSquare,
  ListBullets,
  ListNumbers,
  Quotes,
  Rows,
  Table,
  TextAlignCenter,
  TextAlignLeft,
  TextAlignRight,
  TextB,
  Textbox,
  TextHOne,
  TextHTwo,
  TextItalic,
  TextT,
  TextUnderline,
} from '@phosphor-icons/react';

export interface TextFormat {
  style: PlanDocParagraphStyle;
  align: PlanDocAlign;
  bold: boolean;
  italic: boolean;
  underline: boolean;
}
export type InsertKind = 'box' | 'table' | 'chart' | 'picture' | 'break';

const STYLES: { value: PlanDocParagraphStyle; label: string; icon: Icon }[] = [
  { value: 'p', label: 'Normal text', icon: TextT },
  { value: 'h1', label: 'Heading 1', icon: TextHOne },
  { value: 'h2', label: 'Heading 2', icon: TextHTwo },
  { value: 'bullet', label: 'Bulleted list', icon: ListBullets },
  { value: 'number', label: 'Numbered list', icon: ListNumbers },
  { value: 'quote', label: 'Quote', icon: Quotes },
];
const ALIGNS: { value: PlanDocAlign; label: string; icon: Icon }[] = [
  { value: 'left', label: 'Align left', icon: TextAlignLeft },
  { value: 'center', label: 'Center', icon: TextAlignCenter },
  { value: 'right', label: 'Align right', icon: TextAlignRight },
];
const INSERTS: { value: InsertKind; label: string; icon: Icon }[] = [
  { value: 'box', label: 'Text box', icon: Textbox },
  { value: 'table', label: 'Table', icon: Table },
  { value: 'chart', label: 'Chart', icon: ChartBar },
  { value: 'picture', label: 'Picture', icon: ImageSquare },
  { value: 'break', label: 'Page break', icon: Rows },
];

function Tool({
  icon: Glyph,
  label,
  pressed,
  disabled,
  onClick,
}: {
  icon: Icon;
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      // The text keeps its selection.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`inline-flex size-9 items-center justify-center rounded-lg text-heading hover:bg-canvas disabled:opacity-40 ${pressed ? 'bg-info-soft text-action' : ''}`}
    >
      <Glyph aria-hidden weight="bold" className="size-5" />
    </button>
  );
}
const Divide = () => <span aria-hidden className="mx-1 h-6 w-px bg-border" />;

export function DocToolbar({
  format,
  canUndo,
  canRedo,
  busy,
  onUndo,
  onRedo,
  onMark,
  onStyle,
  onAlign,
  onInsert,
}: {
  /** Null while the caret is in no formatted text. */
  format: TextFormat | null;
  canUndo: boolean;
  canRedo: boolean;
  /** A picture is going up. */
  busy: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onMark: (mark: 'bold' | 'italic' | 'underline') => void;
  onStyle: (style: PlanDocParagraphStyle) => void;
  onAlign: (align: PlanDocAlign) => void;
  onInsert: (kind: InsertKind) => void;
}) {
  const off = format === null;
  return (
    <div
      role="toolbar"
      aria-label="Document tools"
      data-testid="doc-toolbar"
      className="sticky top-0 z-20 flex flex-wrap items-center gap-0.5 rounded-xl bg-surface p-2 shadow-md"
    >
      <Tool icon={ArrowCounterClockwise} label="Undo" disabled={!canUndo} onClick={onUndo} />
      <Tool icon={ArrowClockwise} label="Redo" disabled={!canRedo} onClick={onRedo} />
      <Divide />
      {STYLES.map((s) => (
        <Tool
          key={s.value}
          icon={s.icon}
          label={s.label}
          disabled={off}
          pressed={format?.style === s.value}
          onClick={() => onStyle(s.value)}
        />
      ))}
      <Divide />
      <Tool
        icon={TextB}
        label="Bold"
        disabled={off}
        pressed={format?.bold ?? false}
        onClick={() => onMark('bold')}
      />
      <Tool
        icon={TextItalic}
        label="Italic"
        disabled={off}
        pressed={format?.italic ?? false}
        onClick={() => onMark('italic')}
      />
      <Tool
        icon={TextUnderline}
        label="Underline"
        disabled={off}
        pressed={format?.underline ?? false}
        onClick={() => onMark('underline')}
      />
      <Divide />
      {ALIGNS.map((a) => (
        <Tool
          key={a.value}
          icon={a.icon}
          label={a.label}
          disabled={off}
          pressed={format?.align === a.value}
          onClick={() => onAlign(a.value)}
        />
      ))}
      <Divide />
      {INSERTS.map(({ value, label, icon: Glyph }) => (
        <button
          key={value}
          type="button"
          aria-label={`Insert ${label.toLowerCase()}`}
          disabled={busy && value === 'picture'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onInsert(value)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-heading hover:bg-canvas disabled:opacity-40"
        >
          <Glyph aria-hidden weight="bold" className="size-5 text-action" />
          {busy && value === 'picture' ? 'Uploading…' : label}
        </button>
      ))}
    </div>
  );
}
