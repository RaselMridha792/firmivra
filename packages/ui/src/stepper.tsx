import { Check } from '@phosphor-icons/react';
import type { ReactNode } from 'react';

export interface StepItem {
  id: string;
  label: string;
}

/**
 * Progress is announced without making incomplete steps look finished. With `onStepClick` every
 * other step is a real button (mouse, Tab, Enter or Space), backwards as well as forwards, and a
 * "Step X of Y" line says where you are (Payroll Review 3 B02). Without it the steps are plain
 * list items, not buttons.
 */
export function Stepper({
  steps,
  current,
  label = 'Setup progress',
  variant = 'list',
  onStepClick,
}: {
  steps: StepItem[];
  current: string;
  label?: string;
  /** `wizard`: numbered circles on one line with the label below, as in the multi-step forms. */
  variant?: 'list' | 'wizard';
  /** Makes the steps navigable: called with the chosen step's id (never the current one). */
  onStepClick?: (stepId: string) => void;
}) {
  const index = steps.findIndex((step) => step.id === current);
  const wizard = variant === 'wizard';
  // The step's own content: a button when navigable and not the current step, else plain.
  const body = (step: StepItem, number: number, inner: ReactNode) =>
    onStepClick && number !== index ? (
      <button
        type="button"
        className={`flex cursor-pointer items-center gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-focus ${wizard ? 'flex-col' : ''}`}
        aria-label={`Go to step ${number + 1} of ${steps.length}: ${step.label}`}
        onClick={() => onStepClick(step.id)}
      >
        {inner}
      </button>
    ) : (
      inner
    );
  const position =
    onStepClick && index >= 0 ? (
      <p className="mt-2 text-sm text-muted" role="status" data-testid="stepper-position">
        Step {index + 1} of {steps.length}: {steps[index]!.label}
      </p>
    ) : null;
  if (wizard)
    return (
      <div>
        <ol aria-label={label} className="flex">
          {steps.map((step, number) => {
            const done = number < index;
            return (
              <li
                key={step.id}
                aria-current={step.id === current ? 'step' : undefined}
                className="relative flex flex-1 flex-col items-center gap-2 text-center text-sm"
              >
                {number > 0 ? (
                  <span
                    aria-hidden="true"
                    className={`absolute top-4 right-1/2 h-0.5 w-full ${number <= index ? 'bg-action' : 'bg-border'}`}
                  />
                ) : null}
                {body(
                  step,
                  number,
                  <>
                    <span
                      aria-hidden="true"
                      className={`relative z-10 flex size-8 items-center justify-center rounded-full border-2 text-sm font-semibold ${number <= index ? 'border-action bg-action text-on-action' : 'border-border bg-surface text-muted'}`}
                    >
                      {done ? <Check weight="bold" className="size-4" /> : number + 1}
                    </span>
                    <span
                      className={number === index ? 'font-semibold text-heading' : 'text-muted'}
                    >
                      {step.label}
                      {done ? <span className="sr-only">, completed</span> : null}
                    </span>
                  </>,
                )}
              </li>
            );
          })}
        </ol>
        {position}
      </div>
    );
  return (
    <div>
      <ol aria-label={label} className="flex flex-wrap gap-4">
        {steps.map((step, number) => (
          <li
            key={step.id}
            aria-current={step.id === current ? 'step' : undefined}
            className="flex items-center gap-2 text-sm"
          >
            {body(
              step,
              number,
              <>
                <span
                  aria-hidden="true"
                  className={`flex h-8 w-8 items-center justify-center rounded-full ${number <= index ? 'bg-action text-on-action' : 'bg-disabled text-muted'}`}
                >
                  {number < index ? '✓' : number + 1}
                </span>
                <span className={step.id === current ? 'font-semibold text-heading' : 'text-muted'}>
                  {step.label}
                  {number < index ? <span className="sr-only">, completed</span> : null}
                </span>
              </>,
            )}
          </li>
        ))}
      </ol>
      {position}
    </div>
  );
}
