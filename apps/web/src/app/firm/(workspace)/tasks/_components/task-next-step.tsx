'use client';

import { ArrowRight, CheckCircle, Info, LockSimple, Warning } from '@phosphor-icons/react';
import Link from 'next/link';
import { useFirmZone } from '../../../../../lib/firm-zone';
import { nextStep, type NextStep, type NextStepShape } from './next-step';
import { dueText } from './task-shared';

const TONE: Record<NextStep['kind'], string> = {
  blocked: 'border-danger bg-danger-soft',
  attention: 'border-warning bg-warning-soft',
  next: 'border-info bg-info-soft',
  done: 'border-success bg-success-soft',
  closed: 'border-border bg-canvas',
};
const ICON = {
  blocked: LockSimple,
  attention: Warning,
  next: ArrowRight,
  done: CheckCircle,
  closed: Info,
} as const;

export function NextStepPanel({ task }: { task: NextStepShape }) {
  const zone = useFirmZone();
  const step = nextStep(task, task.dueOn ? dueText(task, zone) : null);
  const Glyph = ICON[step.kind];
  return (
    <section
      aria-label="Next step"
      id="task-next-step"
      data-testid="task-next-step"
      data-kind={step.kind}
      className={`flex items-start gap-3 rounded-card border p-4 text-sm ${TONE[step.kind]}`}
    >
      <Glyph aria-hidden weight="fill" className="mt-0.5 size-5 shrink-0 text-heading" />
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="font-semibold text-heading">{step.title}</h2>
        <p className="text-text">{step.text}</p>
        {step.link ? (
          <Link href={step.link.href} className="w-fit font-medium text-link hover:underline">
            {step.link.label}
          </Link>
        ) : null}
      </div>
    </section>
  );
}
