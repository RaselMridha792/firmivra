'use client';

import type { PlanDocParagraph } from '@firmivra/types';
import { memo, type KeyboardEvent, useEffect, useLayoutEffect, useRef } from 'react';
import { caretAt, needsRebuild, paragraphNode, readParagraphs } from './rich-dom';

/** The text the toolbar works on: the one the caret was last in. */
export interface ActiveText {
  blockId: string;
  root: HTMLElement;
  /** Reads the text again after the toolbar changed it. */
  emit: () => void;
}

/** The top-level paragraph a node of the text is in. */
export function paragraphOf(root: HTMLElement, node: Node | null): HTMLElement | null {
  let at = node;
  while (at && at.parentNode !== root) at = at.parentNode;
  return at instanceof HTMLElement ? at : null;
}

/**
 * Formatted text written straight on the page. The browser edits it; every change is read back
 * into the document. It is drawn again only when the document changed from elsewhere (undo, a
 * block moved into it), so the caret stays where the writer left it.
 */
export const RichText = memo(function RichText({
  blockId,
  paragraphs,
  editable,
  label,
  box = false,
  onChange,
  onActive,
}: {
  blockId: string;
  paragraphs: PlanDocParagraph[];
  editable: boolean;
  label: string;
  /** Inside a text box: its paragraphs do not break over pages one by one. */
  box?: boolean;
  onChange: (blockId: string, paragraphs: PlanDocParagraph[]) => void;
  onActive: (active: ActiveText) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const shownRef = useRef<PlanDocParagraph[] | null>(null);

  // Before the page layout is worked out (the editor's own layout effect runs after its children's).
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || shownRef.current === paragraphs) return;
    const focused = root.contains(document.activeElement);
    root.replaceChildren(...paragraphs.map(paragraphNode));
    shownRef.current = paragraphs;
    if (focused && root.lastChild) caretAt(root.lastChild, true);
  }, [paragraphs]);
  useEffect(() => {
    document.execCommand('defaultParagraphSeparator', false, 'p');
  }, []);

  const emit = () => {
    const root = ref.current;
    if (!root) return;
    const next = readParagraphs(root);
    if (needsRebuild(root)) {
      root.replaceChildren(...next.map(paragraphNode));
      if (root.lastChild) caretAt(root.lastChild, true);
    }
    shownRef.current = next;
    onChange(blockId, next);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const root = ref.current;
    if (!root || (e.key !== 'Enter' && e.key !== 'Backspace') || e.shiftKey) return;
    const selection = window.getSelection();
    const p = paragraphOf(root, selection?.anchorNode ?? null);
    const style = p?.dataset['s'];
    if (!p || !style || style === 'p' || !selection?.isCollapsed) return;
    // Enter or Backspace on an empty list line ends the list, as in Word.
    if (!p.textContent) {
      e.preventDefault();
      p.dataset['s'] = 'p';
      emit();
      return;
    }
    // Enter at the end of a heading goes on in plain text.
    if (e.key === 'Enter' && (style === 'h1' || style === 'h2')) {
      const rest = document.createRange();
      rest.selectNodeContents(p);
      rest.setStart(selection.focusNode!, selection.focusOffset);
      if (rest.toString()) return;
      e.preventDefault();
      const next = paragraphNode({ style: 'p', align: 'left', runs: [] });
      p.after(next);
      caretAt(next);
      emit();
    }
  };

  return (
    <div
      ref={ref}
      data-rich=""
      {...(box ? { 'data-box': '' } : { 'data-flow': '' })}
      data-block-text={blockId}
      role="textbox"
      aria-multiline="true"
      aria-label={label}
      aria-readonly={!editable}
      contentEditable={editable}
      suppressContentEditableWarning
      spellCheck={editable}
      className={`text-text ${editable ? 'hover:bg-canvas/40 focus:bg-transparent' : ''}`}
      onInput={emit}
      onKeyDown={onKeyDown}
      onFocus={() => ref.current && onActive({ blockId, root: ref.current, emit })}
      onPaste={(e) => {
        // Plain text only: a page's own styles never come along.
        e.preventDefault();
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
      }}
      onDrop={(e) => e.preventDefault()}
    />
  );
});

/** A table cell's plain text. */
export const CellText = memo(function CellText({
  text,
  editable,
  label,
  maxLength,
  className = '',
  placeholder,
  onChange,
  onFocus,
}: {
  text: string;
  editable: boolean;
  label: string;
  maxLength: number;
  className?: string;
  /** Shown while it is empty. */
  placeholder?: string;
  onChange: (text: string) => void;
  onFocus?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const shownRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!ref.current || shownRef.current === text) return;
    ref.current.textContent = text;
    shownRef.current = text;
  }, [text]);
  return (
    <div
      ref={ref}
      role="textbox"
      aria-label={label}
      aria-readonly={!editable}
      contentEditable={editable ? 'plaintext-only' : false}
      suppressContentEditableWarning
      data-placeholder={placeholder}
      className={`min-h-[1lh] whitespace-pre-wrap outline-none [overflow-wrap:anywhere] empty:before:text-muted empty:before:content-[attr(data-placeholder)] ${className}`}
      onFocus={onFocus}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.preventDefault();
      }}
      onInput={() => {
        const el = ref.current;
        if (!el) return;
        const next = (el.textContent ?? '').replace(/[\r\n]+/g, ' ').slice(0, maxLength);
        if (next !== el.textContent) {
          el.textContent = next;
          caretAt(el, true);
        }
        shownRef.current = next;
        onChange(next);
      }}
    />
  );
});
