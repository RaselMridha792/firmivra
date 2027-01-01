'use client';

import { Button, Card, Checkbox, Input, Radio } from '@firmivra/ui';
import { ArrowRight, ChevronDown, Eye, EyeOff, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import type { IntakeStep } from '@firmivra/types';
import type { FormLook } from './intake-layout';

export const compactInput = 'min-h-11 w-full px-2! py-1! text-sm! sm:min-h-7';

export function SectionPanel({
  number,
  title,
  subtitle,
  icon,
  iconPosition = 'end',
  aside,
  bar = false,
  badge,
  size = 'panel',
  action,
  tint = false,
  plain = false,
  tone,
  numberInTitle = false,
  badgeDark = false,
  compact = false,
  children,
  className = '',
}: {
  number?: number | undefined;
  title: string;
  subtitle?: string | undefined;
  icon?: ReactNode;
  iconPosition?: 'start' | 'end';
  aside?: ReactNode;
  /** A tinted bar: the title on the left and the fields on the right (a form's comments). */
  bar?: boolean | undefined;
  /** An icon in the number's circle instead of a number. */
  badge?: ReactNode;
  /** `intro`: the step's own heading, large and unnumbered; `none`: no header at all. */
  size?: 'panel' | 'intro' | 'none';
  /** A button at the header's end ("Edit Information"). */
  action?: ReactNode;
  tint?: boolean | undefined;
  /** No box: a large heading on the page. */
  plain?: boolean | undefined;
  tone?: 'danger' | 'warm' | undefined;
  /** "1. Title" instead of the number in a circle. */
  numberInTitle?: boolean | undefined;
  /** A navy badge circle with a white icon. */
  badgeDark?: boolean | undefined;
  /** A smaller title (a panel in a column of three). */
  compact?: boolean | undefined;
  children: ReactNode;
  className?: string;
}) {
  const titleId = useId();
  // "Business Information (if applicable)": a lower-case bracket smaller, as the mockups set it
  // ("Business Income (Gross Receipts)" keeps its size).
  const bracket = /^(.*\S)\s+(\([a-z][^()]*\))$/.exec(title);
  return (
    <Card
      data-intake-panel
      // #1919 review (Dec 17): a bar or a heading says so itself, so the scale's line under a
      // card's title never depends on parts of class names.
      data-intake-panel-kind={bar ? 'bar' : plain ? 'heading' : 'card'}
      aria-labelledby={titleId}
      className={`min-w-0 border-folder-border! p-3! ${plain ? 'shadow-none!' : 'shadow-md! transition-shadow focus-within:shadow-lg! sm:p-4!'} ${aside ? 'grid items-start gap-x-3 lg:grid-cols-2' : ''} ${bar ? 'bg-accent-soft! sm:flex sm:items-center sm:gap-4' : ''} ${tint ? 'bg-accent-soft!' : ''} ${plain ? 'border-0! bg-transparent! px-0!' : ''} ${tone === 'danger' ? 'border-danger! bg-danger-soft!' : tone === 'warm' ? 'border-accent! bg-accent-soft!' : ''} ${className}`}
    >
      <header
        className={`flex items-center gap-3 ${size === 'none' ? 'sr-only' : bar ? 'mb-2 sm:mb-0 sm:w-5/12' : 'mb-2'}`}
      >
        {badge && (
          <span
            aria-hidden="true"
            className={`grid size-11 shrink-0 place-items-center rounded-full text-on-action ${badgeDark ? 'bg-heading' : 'bg-action'}`}
          >
            {badge}
          </span>
        )}
        {number !== undefined && !badge && !numberInTitle && !plain && (
          <span
            aria-hidden="true"
            className="grid size-11 shrink-0 place-items-center rounded-full bg-navigation font-display text-3xl leading-none text-(--color-step-number,var(--color-accent)) lining-nums"
          >
            {number}
          </span>
        )}
        {icon && iconPosition === 'start' && (
          <span aria-hidden="true" className="shrink-0 text-accent">
            {icon}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h2
            id={titleId}
            className={`font-display leading-tight font-bold text-heading ${bar ? 'text-base' : size === 'intro' || plain ? 'text-3xl' : numberInTitle || compact ? 'text-lg' : 'text-xl'}`}
          >
            {number !== undefined && (numberInTitle || plain) && `${number}. `}
            {bracket ? (
              <>
                {bracket[1]}{' '}
                <span className="font-sans text-sm font-normal text-firm-primary">
                  {bracket[2]}
                </span>
              </>
            ) : (
              title
            )}
          </h2>
          {subtitle && (
            <p className={`text-firm-primary ${size === 'intro' ? 'mt-1 text-sm' : 'text-sm'}`}>
              {subtitle}
            </p>
          )}
        </div>
        {icon && iconPosition === 'end' && (
          <span aria-hidden="true" className="shrink-0 text-accent">
            {icon}
          </span>
        )}
        {action}
      </header>
      {aside ? (
        <>
          <div className="min-w-0 lg:col-start-1">{children}</div>
          <aside className="mt-3 min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-0">
            {aside}
          </aside>
        </>
      ) : (
        children
      )}
    </Card>
  );
}

export function ChoiceGroup({
  label,
  options,
  value,
  onChange,
  multiple = false,
  disabled = false,
  error,
  compact = false,
}: {
  label: string;
  options: readonly string[];
  value: string | string[];
  onChange: (value: string | string[]) => void;
  multiple?: boolean;
  disabled?: boolean;
  error?: string;
  compact?: boolean;
}) {
  const id = useId();
  const selected = Array.isArray(value) ? value : [value];
  return (
    <fieldset
      disabled={disabled}
      aria-invalid={!!error}
      aria-describedby={error ? `${id}-error` : undefined}
      className={`min-w-0 ${compact ? 'flex flex-wrap items-center justify-between gap-x-2' : ''}`}
    >
      <legend className={compact ? 'sr-only' : 'mb-1 text-sm text-firm-primary'}>{label}</legend>
      {compact && (
        <span aria-hidden="true" className="flex-1 text-sm text-firm-primary">
          {label}
        </span>
      )}
      <div className="flex shrink-0 flex-wrap gap-x-4 gap-y-1">
        {options.map((option) =>
          multiple ? (
            <Checkbox
              key={option}
              name={id}
              label={option}
              className="gap-2! text-sm! sm:min-h-6"
              checked={selected.includes(option)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...selected.filter(Boolean), option]
                    : selected.filter((item) => item !== option),
                )
              }
            />
          ) : (
            <Radio
              key={option}
              name={id}
              label={option}
              className="gap-2! text-sm! sm:min-h-6"
              checked={value === option}
              onChange={() => onChange(option)}
            />
          ),
        )}
      </div>
      {error && (
        <p id={`${id}-error`} className="w-full text-sm text-danger">
          {error}
        </p>
      )}
    </fieldset>
  );
}

export function YesNoQuestion(
  props: Omit<Parameters<typeof ChoiceGroup>[0], 'options' | 'multiple'>,
) {
  return <ChoiceGroup {...props} options={['Yes', 'No']} compact />;
}

export function MaskedInput({
  label,
  value,
  onChange,
  error,
  disabled,
  kind = 'SSN',
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  disabled?: boolean;
  kind?: 'SSN' | 'EIN';
}) {
  const [visible, setVisible] = useState(false);
  const displayed =
    kind === 'SSN'
      ? value.replace(/^(\d{3})(\d{2})(\d{1,4})$/, '$1-$2-$3')
      : value.replace(/^(\d{2})(\d{1,7})$/, '$1-$2');
  return (
    <div className="relative [&_label]:text-sm">
      <Input
        label={label}
        value={visible ? displayed : value}
        type={visible ? 'text' : 'password'}
        autoComplete="off"
        inputMode="numeric"
        maxLength={visible ? 11 : 9}
        placeholder={kind === 'SSN' ? '___-__-____' : '__-_______'}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, 9))}
        error={error}
        className={`${compactInput} pr-10!`}
      />
      <Button
        variant="ghost"
        disabled={disabled}
        aria-label={`${visible ? 'Hide' : 'Show'} ${label.replace(/\s\*$/, '')}`}
        aria-pressed={visible}
        onClick={() => setVisible(!visible)}
        className="absolute top-5 right-1 min-h-7 px-1! py-1!"
      >
        {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </Button>
    </div>
  );
}

export function Repeater({
  title,
  ids,
  children,
  onAdd,
  onRemove,
  disabled = false,
  error,
}: {
  title: string;
  ids: string[];
  children: (index: number) => ReactNode;
  onAdd: () => void;
  onRemove: (index: number) => void;
  disabled?: boolean;
  error?: string;
}) {
  return (
    <div className="space-y-2">
      {ids.map((id, index) => (
        <details
          key={id}
          open
          data-testid={`${title.toLowerCase()}-${index + 1}`}
          className="rounded-control border border-folder-border"
        >
          <summary className="flex cursor-pointer items-center gap-2 rounded-t-control bg-folder-surface px-2 py-1 text-sm font-semibold text-heading">
            <ChevronDown aria-hidden="true" className="size-4" />
            {title} {index + 1}
            <Button
              variant="ghost"
              disabled={disabled}
              aria-label={`Remove ${title.toLowerCase()} ${index + 1}`}
              onClick={(event) => {
                event.preventDefault();
                onRemove(index);
              }}
              className="ml-auto min-h-7 px-1! py-1!"
            >
              <Trash2 aria-hidden="true" className="size-4" />
            </Button>
          </summary>
          <div className="space-y-2 p-2">{children(index)}</div>
        </details>
      ))}
      {error && <p className="text-sm text-danger">{error}</p>}
      <Button
        variant="outline"
        disabled={disabled}
        onClick={onAdd}
        className="w-full border-dashed text-sm! sm:min-h-7"
      >
        <Plus aria-hidden="true" className="size-4" />
        Add Another {title}
      </Button>
    </div>
  );
}

export function IntakeStepper({
  steps,
  current,
  onEdit,
  boxed = false,
}: {
  /** `skipped`: a step the answers leave out (Annual's business step for a personal return). */
  steps: { id: number; label: string; skipped?: boolean; hint?: string | undefined }[];
  current: number;
  onEdit: (step: number) => void;
  /** In a white box, the steps not reached in grey (Tax Planning's mockups). */
  boxed?: boolean | undefined;
}) {
  const tipId = useId();
  // #1919 review (Dec 17): a tip also opens on a tap (touch has no hover), for a step not reached
  // yet too, and Esc closes the one open (WCAG 1.4.13).
  const [tapped, setTapped] = useState<number | null>(null);
  const [closed, setClosed] = useState(false);
  // Esc closes the tip wherever focus is (a tap on a title leaves it on the page).
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setTapped(null);
      setClosed(true);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, []);
  // #74 review (Dec 17): a firm's own form can have up to 10 steps and a review step. Then the
  // bar is compact: numbers only, the current step's title under its number and each other
  // step's title in its tip, so the bar never grows wider than the form (at 1165 px it ran under
  // the Help rail and covered Continue).
  const compact = steps.length > 6;
  return (
    <ol
      aria-label="Intake progress"
      onPointerOver={() => setClosed(false)}
      onFocus={() => setClosed(false)}
      className={`mt-4 mb-6 flex ${boxed ? 'rounded-card border border-folder-border bg-surface px-2 py-3 shadow-sm' : ''}`}
    >
      {steps.map(({ id, label, skipped, hint }, index) => {
        // A step's description is a tip on its title (on hover, and while its number has focus),
        // not a block of text under it: with many steps it ran 6 to 10 lines (PM's call, Dec 16).
        const showTitle = !compact || current === id;
        const tip = (hint || !showTitle) && !skipped ? `${tipId}-${String(id)}` : undefined;
        const canOpen = id <= current && !skipped;
        // A tip opens toward the middle of the bar, so it never runs off the page.
        const side = index < steps.length / 2 ? 'left-0' : 'right-0';
        const toggleTip = () => setTapped((open) => (open === id ? null : id));
        return (
          <li
            key={id}
            aria-current={current === id ? 'step' : undefined}
            className="group/step relative flex min-w-0 flex-1 flex-col items-center gap-1 text-center text-xs font-semibold text-firm-primary"
          >
            {index < steps.length - 1 && (
              <span
                aria-hidden="true"
                className="absolute top-4.5 left-1/2 h-px w-full bg-action"
              />
            )}
            <Button
              variant="ghost"
              // A step not reached yet stays focusable, so its tip can be read by keyboard.
              // `[&]:` beats the kit's own 44px height, which made the circle an oval in the client
              // portal; Begin Online's scale still sets both sides.
              aria-disabled={canOpen ? undefined : true}
              onClick={() => {
                if (canOpen) onEdit(id);
                else if (tip) toggleTip();
              }}
              aria-label={skipped ? `${label} (not needed)` : `Go to ${label}`}
              aria-describedby={tip}
              className={`relative w-9 rounded-full! [&]:min-h-9 p-0! text-lg! font-bold! ${current === id ? 'bg-action! text-on-action!' : boxed ? 'bg-muted! text-on-action!' : 'bg-folder-surface! text-firm-primary!'} ${skipped ? 'opacity-50' : ''} ${canOpen ? '' : 'cursor-default'}`}
            >
              <span aria-hidden="true">{index + 1}</span>
            </Button>
            <span className="group/title relative max-w-full px-1">
              {/* The number is the keyboard's way to the step; the title is the mouse's. */}
              <span
                data-testid="step-title"
                onClick={canOpen ? () => onEdit(id) : tip ? toggleTip : undefined}
                className={`${showTitle ? '' : 'sr-only'} ${canOpen ? 'cursor-pointer transition-colors group-hover/title:text-action' : 'cursor-default'} ${skipped ? 'font-normal text-muted line-through' : ''}`}
              >
                {label}
              </span>
              {tip && (
                // Padding, not a margin, joins title and tip, so the mouse can move onto the tip.
                <span
                  id={tip}
                  role="tooltip"
                  className={`absolute top-full z-30 w-56 max-w-[calc(100vw-2rem)] pt-1 text-left text-sm font-normal text-text ${tapped === id ? 'block' : closed ? 'hidden' : `hidden ${showTitle ? 'group-hover/title:block' : 'group-hover/step:block'} group-focus-within/step:block`} ${side}`}
                >
                  <span className="block rounded-xl border border-divider bg-surface p-3 shadow-lg">
                    {showTitle ? null : (
                      <span className="block font-semibold text-heading">{label}</span>
                    )}
                    {hint}
                  </span>
                </span>
              )}
            </span>
            {skipped && <span className="text-xs text-muted">Not needed</span>}
          </li>
        );
      })}
    </ol>
  );
}

export function ReviewCard({
  title,
  icon,
  onEdit,
  children,
  className = '',
}: {
  title: string;
  icon?: ReactNode;
  onEdit?: (() => void) | undefined;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={`min-w-0 border-folder-border! p-3! shadow-md! ${className}`}>
      <header className="mb-2 flex items-center gap-3">
        {icon && <span className="shrink-0 text-accent">{icon}</span>}
        <h3 className="min-w-0 flex-1 font-display text-lg font-bold text-heading">{title}</h3>
        {onEdit && (
          <Button
            variant="outline"
            onClick={onEdit}
            aria-label={`Edit ${title}`}
            className="min-h-8 gap-1! px-3! py-1! text-sm!"
          >
            <Pencil aria-hidden="true" className="size-3" />
            Edit
          </Button>
        )}
      </header>
      {children}
    </Card>
  );
}

/** Label, answer, an optional key (when two labels read the same) and `wide` for a table answer. */
export function ReviewRows({ rows }: { rows: [string, ReactNode, string?, boolean?][] }) {
  return (
    <dl className="overflow-hidden rounded-control border border-folder-border text-sm">
      {rows.map(([label, value, id, wide]) => (
        <div
          key={id ?? label}
          className={`border-b border-folder-border last:border-0 ${wide ? '' : 'grid grid-cols-2'}`}
        >
          <dt
            className={`px-2 py-1 text-firm-primary ${wide ? (label ? 'font-semibold' : 'sr-only') : 'border-r border-folder-border'}`}
          >
            {label}
          </dt>
          <dd className={`min-w-0 break-words text-text ${wide && !label ? '' : 'px-2 py-1'}`}>
            {value || 'Not provided'}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function ContinueButton({ label = 'Continue' }: { label?: string }) {
  return (
    <Button type="submit" className="min-w-40">
      {label}
      <ArrowRight aria-hidden="true" className="size-4" />
    </Button>
  );
}

/**
 * Intake Forms Review 3 SH-03: "Step 2 of 4: Taxes and Income" under the form's name, counting the
 * steps this person sees (a step the answers leave out is not counted).
 */
export function StepLine({
  number,
  total,
  title,
}: {
  number: number;
  total: number;
  title: string;
}) {
  return (
    <p
      className="mt-2 font-display text-xl leading-tight font-bold text-heading"
      data-testid="step-line"
    >
      Step {number} of {total}: {title}
    </p>
  );
}

/** The line under a step's name in the stepper: the form's own, else its subtitle (SH-03). */
export function stepperHint(
  look: Pick<FormLook, 'stepperHints' | 'stepperHintsFromSubtitles'>,
  step: Pick<IntakeStep, 'key' | 'subtitle'>,
  fill: (text: string) => string,
): string | undefined {
  const own = look.stepperHints?.[step.key];
  if (own) return own;
  return look.stepperHintsFromSubtitles && step.subtitle ? fill(step.subtitle) : undefined;
}
