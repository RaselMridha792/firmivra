'use client';

import {
  type AdvisoryPlanDetail,
  type AdvisoryPlanSectionKey,
  type AdvisoryPlanSectionView,
  planKindOf,
  planSections,
} from '@firmivra/types';
import { Checkbox, Textarea } from '@firmivra/ui';
import { ArrowDown, ArrowUp, CheckCircle, Circle, NotePencil } from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';
import { SectionHead, card } from './ba-shared';
import type { WizardStep } from './plan-frame';
import { editedFrom, type SectionEdit, theirText } from './section-edit';

// Business Advisory Review 3 BP-03: a Comprehensive plan's written sections. Each is written in the
// step it belongs to, collapsed until opened, and saved with that step.

/** Where a section is written: its step's address opens on it. */
export const sectionId = (key: AdvisoryPlanSectionKey) =>
  `section-${key.toLowerCase().replace(/_/g, '-')}`;

const stored = (list: AdvisoryPlanSectionView[]) =>
  list.map(({ key, included, text }) => ({ key, included, text: text?.trim() || null }));

/** The plan's sections being edited; `body` is what a step's save adds, empty when unchanged. */
export function usePlanSections(
  plan: Pick<AdvisoryPlanDetail, 'document'> | undefined,
  planType: string,
) {
  const [edits, setEdits] = useState<Partial<Record<AdvisoryPlanSectionKey, SectionEdit>>>({});
  const [shown, setShown] = useState<Partial<Record<AdvisoryPlanSectionKey, boolean>>>({});
  const comprehensive = planKindOf(planType) === 'COMPREHENSIVE';
  // Of every section, whatever type is chosen now: one written before the plan was made Regular is
  // saved with it, and is there again when it is made Comprehensive.
  const saved = planSections('COMPREHENSIVE', plan?.document);
  const sections = saved.map((x) => ({
    ...x,
    text: edits[x.key]?.text ?? x.text,
    included: shown[x.key] ?? x.included,
  }));
  const dirty = JSON.stringify(stored(sections)) !== JSON.stringify(stored(saved));
  return {
    comprehensive,
    sections,
    dirty,
    write: (key: AdvisoryPlanSectionKey, text: string) => {
      const now = saved.find((x) => x.key === key)?.text ?? null;
      setEdits((e) => ({ ...e, [key]: { text, from: editedFrom(e[key], now) } }));
    },
    /** What someone else saved in this section after this edit of it began, or undefined. */
    theirs: (key: AdvisoryPlanSectionKey) =>
      theirText(edits[key], saved.find((x) => x.key === key)?.text ?? null),
    include: (key: AdvisoryPlanSectionKey, on: boolean) => setShown((s) => ({ ...s, [key]: on })),
    body: dirty ? { document: { sections: stored(sections) } } : {},
  };
}
export type PlanSections = ReturnType<typeof usePlanSections>;

/** The sections written in this step; nothing on a Regular plan. */
export function SectionsCard({ drafts, step }: { drafts: PlanSections; step: WizardStep }) {
  const mine = drafts.comprehensive ? drafts.sections.filter((s) => s.step === step) : [];
  if (mine.length === 0) return null;
  return (
    <section className={card} aria-label="Written sections" data-testid="plan-sections">
      <SectionHead
        icon={NotePencil}
        title="Written Sections"
        subtitle="Part of a Comprehensive plan. The client reads these words."
      />
      <div className="flex flex-col gap-2">
        {mine.map((s) => (
          <SectionItem key={s.key} s={s} drafts={drafts} />
        ))}
      </div>
    </section>
  );
}

function SectionItem({ s, drafts }: { s: AdvisoryPlanSectionView; drafts: PlanSections }) {
  // Open when it still needs words, or when a link points at it.
  const [open, setOpen] = useState(
    () =>
      (!s.text && !s.optional) ||
      (typeof window !== 'undefined' && window.location.hash === `#${sectionId(s.key)}`),
  );
  const theirs = drafts.theirs(s.key);
  const state = !s.included
    ? '(left out)'
    : s.text?.trim()
      ? '(written)'
      : s.optional
        ? '(optional)'
        : '(needed to finalize)';
  return (
    <details
      id={sectionId(s.key)}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="rounded-lg border border-divider p-3"
      data-testid="plan-section"
    >
      <summary className="cursor-pointer text-sm font-semibold text-heading">
        {s.title} <span className="font-normal text-muted">{state}</span>
      </summary>
      <div className="mt-3 flex flex-col gap-3">
        {s.optional ? (
          <Checkbox
            label={`Include ${s.title} in the plan`}
            checked={s.included}
            onChange={(e) => drafts.include(s.key, e.target.checked)}
          />
        ) : null}
        {s.included ? (
          <Textarea
            label={s.title}
            hint={s.hint}
            rows={6}
            maxLength={10_000}
            value={s.text ?? ''}
            onChange={(e) => drafts.write(s.key, e.target.value)}
          />
        ) : null}
        {theirs !== undefined ? (
          <div
            role="alert"
            data-testid="section-changed"
            className="rounded-lg bg-warning-soft p-3 text-sm text-heading"
          >
            <p className="font-semibold">
              {theirs === null
                ? 'Someone else cleared this section while you were writing.'
                : 'Someone else saved this section while you were writing. It now says:'}
            </p>
            {theirs === null ? null : <p className="mt-1 whitespace-pre-wrap">{theirs}</p>}
            <p className="mt-1">Saving replaces it with your words above.</p>
          </div>
        ) : null}
      </div>
    </details>
  );
}

/** Step 5: every section in the order it prints, moved up or down, with where it is written. */
export function SectionOrder({
  plan,
  disabled,
  hrefOf,
  onOrder,
}: {
  plan: AdvisoryPlanDetail;
  disabled: boolean;
  hrefOf: (s: AdvisoryPlanSectionView) => string;
  onOrder: (sections: ReturnType<typeof stored>) => void;
}) {
  if (planKindOf(plan.planType) !== 'COMPREHENSIVE') return null;
  const list = planSections(plan.planType, plan.document);
  const move = (from: number, to: number) => {
    const next = [...list];
    next.splice(to, 0, ...next.splice(from, 1));
    onOrder(stored(next));
  };
  const arrow =
    'inline-flex size-11 items-center justify-center rounded-control text-heading hover:bg-brand-50 disabled:opacity-40';
  return (
    <section className={card} aria-label="Plan outline" data-testid="plan-outline">
      <SectionHead
        icon={NotePencil}
        title="Plan Outline"
        subtitle="The sections in the order they print. Move one with its arrows."
      />
      <ol className="flex flex-col divide-y divide-divider">
        {list.map((s, i) => {
          const done = Boolean(s.text) || !s.included || s.optional === true;
          return (
            <li key={s.key} className="flex items-center gap-2 py-1">
              {done ? (
                <CheckCircle aria-hidden weight="fill" className="size-5 shrink-0 text-success" />
              ) : (
                <Circle aria-hidden className="size-5 shrink-0 text-danger" />
              )}
              <Link
                href={hrefOf(s)}
                className="min-w-0 flex-1 text-sm font-medium text-link hover:underline"
              >
                {i + 1}. {s.title}
                <span className="ml-1 font-normal text-muted">
                  {!s.included ? 'left out' : s.text ? '' : s.optional ? 'optional' : 'not written'}
                </span>
              </Link>
              <button
                type="button"
                className={arrow}
                disabled={disabled || i === 0}
                aria-label={`Move ${s.title} up`}
                onClick={() => move(i, i - 1)}
              >
                <ArrowUp aria-hidden weight="bold" className="size-4" />
              </button>
              <button
                type="button"
                className={arrow}
                disabled={disabled || i === list.length - 1}
                aria-label={`Move ${s.title} down`}
                onClick={() => move(i, i + 1)}
              >
                <ArrowDown aria-hidden weight="bold" className="size-4" />
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
