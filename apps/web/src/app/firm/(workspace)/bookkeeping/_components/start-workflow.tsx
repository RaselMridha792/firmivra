'use client';

import {
  BookkeepingStructure,
  type BookkeepingClientWorkspace,
  type BookkeepingWorkflow,
  type BookkeepingWorkflowStarted,
  WORKFLOW_STEP_LENGTH,
  isCloseWorkflow,
  workflowSteps,
} from '@firmivra/types';
import { Button, Input, Modal, Select, Textarea } from '@firmivra/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { TemplatePicker } from '../../../../../components/template-picker';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { BK_ERRORS, BK_KEY } from './bookkeeping-shared';
import { monthOptions, quarterOptions, stepsFrom, stepsProblem } from './workflow-steps';

const WORKFLOWS: { value: BookkeepingWorkflow; label: string }[] = [
  { value: 'ONBOARDING', label: 'Onboarding' },
  { value: 'MONTHLY_CLOSE', label: 'Monthly close' },
  { value: 'QUARTERLY_CLOSE', label: 'Quarterly close' },
  { value: 'CLEANUP', label: 'Cleanup' },
];

/**
 * Templates Review 3 M11: Use a Template on a client's Bookkeeping page. The firm's active
 * Bookkeeping templates start this client's onboarding, monthly or quarterly close, or cleanup;
 * staff review the steps first, and nothing is sent to the client.
 */
export function StartWorkflow({ w }: { w: BookkeepingClientWorkspace }) {
  const [template, setTemplate] = useState<{ id: string; name: string }>();
  return (
    <>
      <TemplatePicker
        kind="BOOKKEEPING"
        context={{ clientId: w.client.id }}
        target="Bookkeeping workflow"
        channel="Bookkeeping workflow"
        maxLength={WORKFLOW_STEP_LENGTH}
        subtitle={`Start an onboarding, a monthly or quarterly close, or a cleanup for ${w.client.displayName}. You review the steps before anything starts.`}
        onPick={() => undefined}
        onChoose={setTemplate}
      />
      {template ? (
        <WorkflowDialog w={w} template={template} onClose={() => setTemplate(undefined)} />
      ) : null}
    </>
  );
}

function WorkflowDialog({
  w,
  template,
  onClose,
}: {
  w: BookkeepingClientWorkspace;
  template: { id: string; name: string };
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const detail = useApiQuery(['templates', 'detail', template.id], () =>
    api.templates.get(template.id),
  );
  const parsed = BookkeepingStructure.safeParse(detail.data?.structure);
  const structure = parsed.success ? parsed.data : null;
  const [workflow, setWorkflow] = useState<BookkeepingWorkflow>('MONTHLY_CLOSE');
  // The words as edited, per workflow; undefined shows the template's own steps.
  const [edited, setEdited] = useState<Partial<Record<BookkeepingWorkflow, string>>>({});
  const [months] = useState(() => monthOptions(new Date()));
  const [quarters] = useState(() => quarterOptions(new Date()));
  const [month, setMonth] = useState(months[1]?.value ?? '');
  const [quarter, setQuarter] = useState(quarters[1]?.value ?? '');
  const [dueOn, setDueOn] = useState('');
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [started, setStarted] = useState<BookkeepingWorkflowStarted>();

  const words = edited[workflow] ?? workflowSteps(structure, workflow).join('\n');
  const steps = stepsFrom(words);
  const problem = stepsProblem(steps);
  const close = isCloseWorkflow(workflow);
  const name = WORKFLOWS.find((o) => o.value === workflow)?.label ?? '';

  const start = useApiMutation(
    () => {
      const base = { templateId: template.id, steps };
      if (workflow === 'MONTHLY_CLOSE')
        return api.bookkeeping.startWorkflow(w.id, { workflow, ...base, periodStart: month });
      if (workflow === 'QUARTERLY_CLOSE')
        return api.bookkeeping.startWorkflow(w.id, { workflow, ...base, periodStart: quarter });
      return api.bookkeeping.startWorkflow(w.id, {
        workflow,
        ...base,
        idempotencyKey,
        ...(dueOn ? { dueOn } : {}),
      });
    },
    {
      onSuccess: async (result) => {
        setStarted(result);
        await qc.invalidateQueries({ queryKey: [...BK_KEY] });
      },
    },
  );

  if (started) {
    const period = started.kind === 'PERIOD';
    return (
      <Modal
        open
        title={`${name} started`}
        subtitle={w.client.displayName}
        onClose={onClose}
        footer={<Button onClick={onClose}>Done</Button>}
      >
        <p className="text-sm text-text" data-testid="workflow-started">
          {period
            ? 'The period is open with these steps as its close checklist. '
            : 'An internal task holds these steps as its checklist. The client does not see it. '}
          <Link
            className="font-medium text-link"
            href={period ? `/bookkeeping/periods/${started.id}` : `/tasks/${started.id}`}
          >
            {period ? 'Open the close checklist' : 'Open the task'}
          </Link>
        </p>
      </Modal>
    );
  }

  return (
    <Modal
      open
      title="Start from a template"
      subtitle={`${template.name} · ${w.client.displayName}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!detail.isSuccess || problem !== null || start.isPending}
            onClick={() => start.mutate()}
          >
            {start.isPending ? 'Starting…' : `Start ${name}`}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="start-workflow">
        <Select
          label="Workflow"
          value={workflow}
          onChange={(e) => setWorkflow(e.target.value as BookkeepingWorkflow)}
          options={WORKFLOWS}
        />
        {workflow === 'MONTHLY_CLOSE' ? (
          <Select
            label="Month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            options={months}
          />
        ) : null}
        {workflow === 'QUARTERLY_CLOSE' ? (
          <Select
            label="Quarter"
            value={quarter}
            onChange={(e) => setQuarter(e.target.value)}
            options={quarters}
          />
        ) : null}
        {close ? null : (
          <Input
            label="Due date (optional)"
            type="date"
            value={dueOn}
            onChange={(e) => setDueOn(e.target.value)}
          />
        )}
        {detail.isPending ? <p className="text-sm text-muted">Loading steps…</p> : null}
        {detail.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(detail.error, BK_ERRORS)}
          </p>
        ) : null}
        {detail.isSuccess && workflowSteps(structure, workflow).length === 0 ? (
          <p className="text-sm text-text" data-testid="workflow-no-steps">
            This template has no steps for this workflow. Type them here for this client, or{' '}
            <Link className="font-medium text-link" href={`/templates/${template.id}/edit`}>
              add them to the template
            </Link>{' '}
            under Structure.
          </p>
        ) : null}
        {detail.isSuccess ? (
          <Textarea
            label="Steps, one on each line"
            rows={10}
            value={words}
            onChange={(e) => setEdited((all) => ({ ...all, [workflow]: e.target.value }))}
          />
        ) : null}
        <p className="text-sm text-muted">
          {close
            ? 'Starting opens this period with these steps as its close checklist. '
            : 'Starting makes one internal task with these steps as its checklist. '}
          Nothing is sent to the client, and the template is not changed.
        </p>
        {steps.length > 0 && problem ? (
          <p role="alert" className="text-sm text-danger">
            {problem}
          </p>
        ) : null}
        {start.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(start.error, BK_ERRORS)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
