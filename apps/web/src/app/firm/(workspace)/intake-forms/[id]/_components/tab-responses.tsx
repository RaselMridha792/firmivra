'use client';

import { shownIntakeKeys } from '@firmivra/types';
import { ClipboardText } from '@phosphor-icons/react';
import { GridTable, GroupTable, InfoCard, SectionRows } from './detail-cards';
import { useDetail } from './detail-frame';
import { Quiet } from './detail-shared';

/** Responses tab: every step and section of the form with the client's answers. */
export function ResponsesTab() {
  const { responses } = useDetail();
  if (!responses) {
    return (
      <InfoCard icon={ClipboardText} title="Responses" edit={false} testId="responses">
        <Quiet>The answers are not available right now.</Quiet>
      </InfoCard>
    );
  }
  const answers = responses.answers;
  // Intake guide B BD-02.3: the questions the client's review lists: one an earlier answer hides
  // (the year-end of a calendar-year business) was never asked, so it is not "Not provided".
  const shown = shownIntakeKeys(responses.definition, answers).fields;
  const steps = responses.definition.steps
    .map((step) => ({
      ...step,
      sections: step.sections.map((s) => ({
        ...s,
        fields: s.fields.filter((f) => shown.has(f.key)),
      })),
    }))
    // A step with only text to read or uploads (the review) has no card here.
    .filter((step) =>
      step.sections.some((s) => s.fields.some((f) => f.type !== 'info' && f.type !== 'upload')),
    );
  const none = Object.keys(answers).length === 0;
  return (
    <div className="flex flex-col gap-6" data-testid="responses">
      {none ? <Quiet>The client has not answered anything yet.</Quiet> : null}
      {steps.map((step) => (
        <div key={step.key} className="flex flex-col gap-3">
          <h2 className="font-display text-xl font-bold text-heading">{step.title}</h2>
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @3xl:grid-cols-2">
            {step.sections
              .filter((s) => s.fields.some((f) => f.type !== 'info' && f.type !== 'upload'))
              .map((section) => (
                <InfoCard
                  key={section.key}
                  icon={ClipboardText}
                  title={section.title}
                  testId={`section-${section.key}`}
                >
                  <div className="flex flex-col gap-3">
                    <SectionRows section={section} answers={answers} />
                    {section.fields.map((f) =>
                      f.type === 'group' ? (
                        <GroupTable key={f.key} field={f} answers={answers} />
                      ) : f.type === 'grid' ? (
                        <GridTable key={f.key} field={f} answers={answers} />
                      ) : null,
                    )}
                  </div>
                </InfoCard>
              ))}
          </div>
        </div>
      ))}
    </div>
  );
}
