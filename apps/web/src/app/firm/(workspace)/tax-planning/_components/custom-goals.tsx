'use client';

import { CUSTOM_GOAL_MAX_LENGTH, MAX_CUSTOM_GOALS } from '@firmivra/types';
import { Input } from '@firmivra/ui';
import { Plus, Trash } from '@phosphor-icons/react';
import { outlined } from './tp-shared';

const key = (goal: string) => goal.trim().toLowerCase();

/** Why a custom goal cannot be saved as it is, in words; undefined when it can. */
export function customGoalProblem(goals: readonly string[], index: number): string | undefined {
  const goal = goals[index] ?? '';
  if (!goal.trim()) return 'Write the goal or remove it';
  if (goal.trim().length > CUSTOM_GOAL_MAX_LENGTH)
    return `Use at most ${CUSTOM_GOAL_MAX_LENGTH} characters`;
  if (goals.some((other, i) => i < index && key(other) === key(goal)))
    return 'This goal is already on the plan';
  return undefined;
}

/** Why the goal typed in the "add" box cannot be added; undefined when it can. */
export function goalDraftProblem(goals: readonly string[], draft: string): string | undefined {
  if (!draft.trim()) return 'Write the goal first';
  if (goals.length >= MAX_CUSTOM_GOALS) return `This plan has ${MAX_CUSTOM_GOALS} custom goals`;
  return customGoalProblem([...goals, draft], goals.length);
}

/** True when every custom goal can be saved. */
export const customGoalsValid = (goals: readonly string[]) =>
  goals.length <= MAX_CUSTOM_GOALS && goals.every((_, i) => !customGoalProblem(goals, i));

/**
 * Tax Planning Review 3 R13: the client's own goals, in their own words. Any number up to 20; each
 * one is edited in place or removed, and a new one is added from the box below the list. Nothing
 * is saved here: the step's own Save sends the whole list, with a goal typed but not yet added.
 */
export function CustomGoals({
  value,
  onChange,
  draft,
  onDraft,
  tried,
  onTried,
  disabled,
  addId,
}: {
  value: string[];
  onChange: (goals: string[]) => void;
  /** The goal being typed in the "add" box; the step keeps it, so its save never loses it. */
  draft: string;
  onDraft: (draft: string) => void;
  /** Says what the typed goal needs (once Add Goal or a save was tried). */
  tried: boolean;
  onTried: (tried: boolean) => void;
  disabled: boolean;
  /** The id of the "add" box, for the step's link to an unfinished field. */
  addId: string;
}) {
  const full = value.length >= MAX_CUSTOM_GOALS;
  const draftProblem = goalDraftProblem(value, draft);
  const add = () => {
    if (full) return;
    if (draftProblem) {
      onTried(true);
      return;
    }
    onChange([...value, draft.trim()]);
    onDraft('');
    onTried(false);
  };
  return (
    <div className="flex flex-col gap-2" data-testid="custom-goals">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-heading">Custom goals</h3>
        <span className="text-xs text-muted" data-testid="custom-goals-count">
          {value.length} of {MAX_CUSTOM_GOALS}
        </span>
      </div>
      <p className="-mt-1 text-sm text-muted">
        The client&apos;s own goals, in their own words. Add as many as the plan needs, up to{' '}
        {MAX_CUSTOM_GOALS}.
      </p>
      {value.length === 0 ? (
        <p className="rounded-lg bg-canvas p-3 text-sm text-muted" data-testid="custom-goals-empty">
          No custom goals yet.
        </p>
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Custom goals">
          {value.map((goal, i) => (
            <li
              // The position is the identity: a goal's text changes as it is typed.
              key={i}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2"
              data-testid="custom-goal-row"
            >
              <Input
                label={`Custom goal ${i + 1}`}
                hideLabel
                value={goal}
                maxLength={CUSTOM_GOAL_MAX_LENGTH + 50}
                disabled={disabled}
                error={customGoalProblem(value, i)}
                onChange={(e) => onChange(value.map((g, j) => (j === i ? e.target.value : g)))}
              />
              <button
                type="button"
                aria-label={`Remove custom goal ${i + 1}`}
                disabled={disabled}
                onClick={() => onChange(value.filter((_, j) => j !== i))}
                className="flex size-11 items-center justify-center rounded text-danger hover:bg-danger-soft disabled:opacity-40"
              >
                <Trash aria-hidden weight="fill" className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <Input
          id={addId}
          label="Add a custom goal"
          placeholder="For example: sell the business in five years"
          value={draft}
          maxLength={CUSTOM_GOAL_MAX_LENGTH + 50}
          disabled={disabled || full}
          hint={
            full
              ? `This plan has ${MAX_CUSTOM_GOALS} custom goals, the most a plan takes. Remove one to add another.`
              : `Up to ${CUSTOM_GOAL_MAX_LENGTH} characters.`
          }
          error={tried ? draftProblem : undefined}
          onChange={(e) => onDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <button
          type="button"
          className={`${outlined} sm:mt-7`}
          disabled={disabled || full}
          onClick={add}
          data-testid="custom-goal-add"
        >
          <Plus aria-hidden weight="bold" className="size-4" /> Add Goal
        </button>
      </div>
    </div>
  );
}
