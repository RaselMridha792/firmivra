'use client';

import { Check, X } from '@phosphor-icons/react';
import { Textarea, type TextareaProps } from '@firmivra/ui';
import { type ReactNode, type RefObject, useEffect, useRef } from 'react';
import { characterCount } from '../../../lib/website-inquiry';

/**
 * A website dialog (FIR-70): a native modal <dialog>, opened when it mounts. The first field (or
 * the first control) gets focus; Escape and the close button call `onClose`; the control that
 * opened it gets focus back when it unmounts. Mount it only while it is open.
 */
export function SiteDialog({
  id,
  labelledBy,
  describedBy,
  closeLabel,
  onClose,
  size = 'md',
  children,
}: {
  id: string;
  labelledBy: string;
  describedBy?: string;
  closeLabel: string;
  onClose: () => void;
  size?: 'sm' | 'md';
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialogRef.current;
    if (!element) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!element.open) element.showModal();
    // After the browser's own dialog focus (the close button): the first field, if there is one.
    const frame = requestAnimationFrame(() =>
      element.querySelector<HTMLElement>('input:not([type="hidden"]), select, textarea')?.focus(),
    );
    return () => {
      cancelAnimationFrame(frame);
      if (element.open) element.close();
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      id={id}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className={`m-auto max-h-[calc(100%-2rem)] overflow-auto rounded-2xl border border-border bg-surface p-0 text-text shadow-lg ${size === 'sm' ? 'w-[min(calc(100%-2rem),32rem)]' : 'w-[min(calc(100%-2rem),44rem)]'}`}
    >
      <div className="relative p-6 sm:p-8">
        <button
          type="button"
          onClick={onClose}
          aria-label={closeLabel}
          className="absolute top-3 right-3 inline-flex size-11 items-center justify-center rounded-full text-heading hover:bg-subtle"
        >
          <X size={22} weight="bold" aria-hidden />
        </button>
        {children}
      </div>
    </dialog>
  );
}

/** A dialog step's eyebrow and heading; the heading takes focus when the step changes. */
export function DialogHeading({
  id,
  eyebrow,
  headingRef,
  sent = false,
  children,
}: {
  id: string;
  eyebrow: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  /** The status step after sending: a check mark beside the eyebrow. */
  sent?: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <div className="flex items-center gap-3 pr-10">
        {sent ? (
          <span
            aria-hidden
            className="flex size-9 items-center justify-center rounded-full bg-success-soft text-success"
          >
            <Check size={20} weight="bold" />
          </span>
        ) : null}
        <p className="text-xs font-bold tracking-eyebrow text-site-teal">{eyebrow}</p>
      </div>
      <h2
        id={id}
        ref={headingRef}
        tabIndex={-1}
        className="mt-2 text-2xl font-bold text-heading focus:outline-none sm:text-3xl"
      >
        {children}
      </h2>
    </>
  );
}

/** Moves focus to the step's heading whenever `step` changes (not on the first render). */
export function useStepFocus(step: string) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRenderRef = useRef(true);
  useEffect(() => {
    if (firstRenderRef.current) {
      firstRenderRef.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [step]);
  return headingRef;
}

/** A message box with the design's "0 / 2,000" count under it (maxLength already stops the typing). */
export function CountedTextarea({
  max,
  value,
  ...props
}: TextareaProps & { max: number; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <Textarea maxLength={max} value={value} {...props} />
      <p aria-hidden className="self-end text-xs text-muted">
        {characterCount(value, max)}
      </p>
    </div>
  );
}

/** One line of a review list. */
export function Detail({
  term,
  value,
  wide = false,
}: {
  term: string;
  value: string;
  wide?: boolean;
}) {
  return (
    <div className={`min-w-0 ${wide ? 'sm:col-span-2' : ''}`}>
      <dt className="text-xs font-bold text-muted">{term}</dt>
      <dd className="mt-1 font-semibold whitespace-pre-line wrap-anywhere text-heading">{value}</dd>
    </div>
  );
}

/** The design's sensitive-information warning, above a form. */
export function SensitiveNote({ children }: { children: ReactNode }) {
  return <p className="mt-3 rounded-xl bg-warning-soft p-3 text-sm text-heading">{children}</p>;
}

/** A send error, read out at once. */
export function SendError({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="mt-4 text-sm font-medium text-danger">
      {message}
    </p>
  ) : null;
}

/** A field people never see: bots fill it, and the API keeps nothing then. */
export function Honeypot({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
      <label>
        Website
        <input
          tabIndex={-1}
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          name="website"
        />
      </label>
    </div>
  );
}
