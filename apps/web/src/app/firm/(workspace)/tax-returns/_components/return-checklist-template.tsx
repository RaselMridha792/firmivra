'use client';

import {
  TAX_CHECKLIST_STEPS_MAX,
  type TaxReturnDetail,
  WORKFLOW_STEP_LENGTH,
} from '@firmivra/types';
import { Select, Textarea } from '@firmivra/ui';
import { useState } from 'react';
import { TemplatePicker } from '../../../../../components/template-picker';
import { stepsFrom, stepsProblem } from '../../../../../components/template-steps';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import { Dialog, useAct, type Notice } from './return-actions';
import { ALL_PARTS, partFor, type ReturnSection, templateParts } from './return-steps';
import { quiet } from './tr-shared';

/**
 * Templates Review 3 M10: Use a Template on a return's Preparation or Reviewer checklist. One of
 * the firm's active Tax Workflow or Task templates; staff review the steps, and they become open
 * lines of this return's own checklist. Nothing is sent, and the template is not changed.
 */
export function ReturnChecklistTemplate({
  detail,
  section,
  title,
  have,
  onNotice,
}: {
  detail: TaxReturnDetail;
  section: ReturnSection;
  title: string;
  /** The lines the checklist has now: the same step is not added twice. */
  have: readonly string[];
  onNotice: Notice;
}) {
  const [template, setTemplate] = useState<{ id: string; name: string }>();
  return (
    <div>
      <TemplatePicker
        kind={['TAX_WORKFLOW', 'TASK']}
        context={{ clientId: detail.client.id }}
        target={title}
        channel="Return checklist"
        maxLength={WORKFLOW_STEP_LENGTH}
        subtitle={`Add steps to this return’s ${title} from a Tax Workflow or Task template. You review them first.`}
        onPick={() => undefined}
        onChoose={setTemplate}
      />
      {template ? (
        <StepsDialog
          detail={detail}
          section={section}
          title={title}
          have={have}
          template={template}
          onNotice={onNotice}
          onClose={() => setTemplate(undefined)}
        />
      ) : null}
    </div>
  );
}

function StepsDialog({
  detail,
  section,
  title,
  have,
  template,
  onNotice,
  onClose,
}: {
  detail: TaxReturnDetail;
  section: ReturnSection;
  title: string;
  have: readonly string[];
  template: { id: string; name: string };
  onNotice: Notice;
  onClose: () => void;
}) {
  const act = useAct(onNotice);
  const q = useApiQuery(['templates', 'detail', template.id], () => api.templates.get(template.id));
  const parts = q.data ? templateParts(q.data) : [];
  const [chosen, setChosen] = useState<string>();
  const part = chosen ?? partFor(section, parts);
  // As edited; undefined shows the chosen part's own steps.
  const [edited, setEdited] = useState<string>();
  const [busy, setBusy] = useState(false);
  const own =
    part === ALL_PARTS ? parts.flatMap((p) => p.items) : (parts[Number(part)]?.items ?? []);
  const words = edited ?? own.join('\n');
  const steps = stepsFrom(words);
  const problem = stepsProblem(steps);
  const known = new Set(have.map((l) => l.toLowerCase()));
  const repeated = steps.filter((s) => known.has(s.toLowerCase())).length;
  const fresh = steps.length - repeated;
  const add = async () => {
    setBusy(true);
    const done = await act(
      () =>
        api.taxReturnWorkspace.addChecklistFromTemplate(detail.id, {
          section,
          templateId: template.id,
          labels: steps.slice(0, TAX_CHECKLIST_STEPS_MAX),
        }),
      `Steps added to the ${title}.`,
    );
    setBusy(false);
    if (done) onClose();
  };
  return (
    <Dialog
      title={`Add to ${title}`}
      subtitle={`${template.name} · ${detail.client.name}, ${detail.taxYear}`}
      confirm="Add Steps"
      busy={busy}
      disabled={!q.isSuccess || problem !== null || fresh === 0}
      onConfirm={() => void add()}
      onClose={onClose}
      testId="return-steps-dialog"
    >
      {q.isPending ? <p className={quiet}>Loading steps…</p> : null}
      {q.isError ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(q.error)}
        </p>
      ) : null}
      {parts.length > 1 ? (
        <Select
          label="Section"
          value={part}
          onChange={(e) => {
            setChosen(e.target.value);
            setEdited(undefined);
          }}
          options={[
            { value: ALL_PARTS, label: 'All sections' },
            ...parts.map((p, i) => ({ value: String(i), label: p.title })),
          ]}
        />
      ) : null}
      {q.isSuccess ? (
        <Textarea
          label="Steps, one on each line"
          rows={8}
          value={words}
          onChange={(e) => setEdited(e.target.value)}
        />
      ) : null}
      {q.isSuccess && problem ? (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      ) : null}
      {repeated > 0 ? (
        <p className={quiet} data-testid="steps-repeated">
          {repeated === 1
            ? '1 step is already on this checklist and is not added again.'
            : `${repeated} steps are already on this checklist and are not added again.`}
        </p>
      ) : null}
      <p className={quiet}>
        They become open lines of this return’s own checklist. Nothing is sent to the client, and
        the template is not changed.
      </p>
    </Dialog>
  );
}
