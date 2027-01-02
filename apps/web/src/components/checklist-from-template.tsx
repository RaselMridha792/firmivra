'use client';

import { WORKFLOW_STEP_LENGTH } from '@firmivra/types';
import { Button, Input, Modal, Select, Textarea } from '@firmivra/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { useApiMutation, useApiQuery } from '../lib/query';
import { TemplatePicker } from './template-picker';
import { stepsFrom, stepsProblem, taskTemplateSteps } from './template-steps';

/** One checklist a screen can start, e.g. a payroll client's onboarding. */
export interface ChecklistChoice {
  value: string;
  label: string;
  /** The task it makes. */
  title: string;
  /** What the task is for, e.g. its pay period. */
  details?: string;
  /** The due date offered; staff may change it. */
  dueOn?: string;
  /** M16: who may be given it, when someone must be named (an escalation's managers). */
  assignees?: readonly { userId: string; name: string }[];
}

interface Props {
  client: { id: string; displayName: string };
  /** The client's service it is for, when the screen is a service's own. */
  engagementId?: string;
  /** M13: the tax plan it is linked to. */
  taxPlanId?: string;
  /** M16: the compliance deadline it is linked to. */
  deadlineId?: string;
  /** What can be started here; the first is chosen. */
  choices: readonly [ChecklistChoice, ...ChecklistChoice[]];
  /** The action, for tests (data-target). */
  target: string;
  /** After a checklist was started and its message closed. */
  onDone?: () => void;
}

/**
 * Templates Review 3 M12: Use a Template where a checklist is needed. One of the firm's active
 * Task templates becomes one internal task for this client, with the steps staff
 * reviewed as its checklist. Nothing is sent to the client; the template is not changed.
 */
export function ChecklistFromTemplate(props: Props) {
  const [template, setTemplate] = useState<{ id: string; name: string }>();
  return (
    <>
      <TemplatePicker
        kind="TASK"
        context={{ clientId: props.client.id }}
        target={props.target}
        channel="Internal task"
        maxLength={WORKFLOW_STEP_LENGTH}
        subtitle={`Start a checklist for ${props.client.displayName} from a Task template. You review the steps before the task is made.`}
        onPick={() => undefined}
        onChoose={setTemplate}
      />
      {template ? (
        <ChecklistDialog {...props} template={template} onClose={() => setTemplate(undefined)} />
      ) : null}
    </>
  );
}

function ChecklistDialog({
  client,
  engagementId,
  taxPlanId,
  deadlineId,
  choices,
  template,
  onDone,
  onClose,
}: Props & { template: { id: string; name: string }; onClose: () => void }) {
  const qc = useQueryClient();
  const detail = useApiQuery(['templates', 'detail', template.id], () =>
    api.templates.get(template.id),
  );
  const [value, setValue] = useState(choices[0].value);
  const choice = choices.find((c) => c.value === value) ?? choices[0];
  // As edited; undefined shows the template's own steps and the choice's own date.
  const [edited, setEdited] = useState<string>();
  const [dates, setDates] = useState<Record<string, string>>({});
  const dueOn = dates[choice.value] ?? choice.dueOn ?? '';
  const [assignee, setAssignee] = useState('');
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const own = detail.data ? taskTemplateSteps(detail.data) : [];
  const words = edited ?? own.join('\n');
  const steps = stepsFrom(words);
  const problem = stepsProblem(steps);
  const linkedId = detail.data?.linkedTemplate?.id;
  const start = useApiMutation(
    () =>
      api.taskWork.create({
        clientId: client.id,
        ...(engagementId ? { engagementId } : {}),
        ...(taxPlanId ? { taxPlanId } : {}),
        ...(deadlineId ? { deadlineId } : {}),
        ...(choice.assignees ? { assignedUserId: assignee } : {}),
        title: choice.title,
        ...(choice.details ? { details: choice.details } : {}),
        ...(dueOn ? { dueOn } : {}),
        clientVisible: false,
        checklist: steps.map((label) => ({ label })),
        // A deadline takes one task for each template, and that one is its Create Task's own.
        ...(linkedId && !deadlineId ? { templateId: linkedId } : {}),
        messageTemplateId: template.id,
        idempotencyKey,
      }),
    { onSuccess: () => qc.invalidateQueries({ queryKey: ['tasks'] }) },
  );

  if (start.isSuccess) {
    const done = () => {
      onClose();
      onDone?.();
    };
    return (
      <Modal
        open
        title={`${choice.label} started`}
        subtitle={client.displayName}
        onClose={done}
        footer={<Button onClick={done}>Done</Button>}
      >
        <p className="text-sm text-text" data-testid="checklist-started">
          An internal task holds these steps as its checklist. The client does not see it.{' '}
          <Link className="font-medium text-link" href={`/tasks/${start.data.id}`}>
            Open the task
          </Link>
        </p>
      </Modal>
    );
  }
  return (
    <Modal
      open
      title="Start a checklist"
      subtitle={`${template.name} · ${client.displayName}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={
              !detail.isSuccess ||
              problem !== null ||
              start.isPending ||
              (choice.assignees !== undefined && !assignee)
            }
            onClick={() => start.mutate()}
          >
            {start.isPending ? 'Starting…' : `Start ${choice.label}`}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="start-checklist">
        {choices.length > 1 ? (
          <Select
            label="Checklist"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            options={choices.map((c) => ({ value: c.value, label: c.label }))}
          />
        ) : null}
        {choice.details ? <p className="text-sm text-text">{choice.details}</p> : null}
        {choice.assignees ? (
          <Select
            label="Assign to *"
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
            options={[
              { value: '', label: 'Choose a person…' },
              ...choice.assignees.map((m) => ({ value: m.userId, label: m.name })),
            ]}
          />
        ) : null}
        <Input
          label="Due date (optional)"
          type="date"
          value={dueOn}
          onChange={(e) => setDates((all) => ({ ...all, [choice.value]: e.target.value }))}
        />
        {detail.isPending ? <p className="text-sm text-muted">Loading steps…</p> : null}
        {detail.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(detail.error)}
          </p>
        ) : null}
        {detail.isSuccess ? (
          <Textarea
            label="Steps, one on each line"
            rows={10}
            value={words}
            onChange={(e) => setEdited(e.target.value)}
          />
        ) : null}
        {detail.isSuccess && problem ? (
          <p role="alert" className="text-sm text-danger">
            {problem}
          </p>
        ) : null}
        <p className="text-sm text-muted">
          This makes one internal task with these steps as its checklist. Nothing is sent to the
          client, and the template is not changed.
        </p>
        {start.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(start.error)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
