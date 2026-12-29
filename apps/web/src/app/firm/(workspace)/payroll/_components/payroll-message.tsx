'use client';

import { MESSAGE_ERRORS, type PayrollRun, type PayrollRunLine } from '@firmivra/types';
import { Button, Input, Modal, Textarea } from '@firmivra/ui';
import { type ReactNode, useState } from 'react';
import { LeaveDialog } from '../../../../../components/leave-message-dialog';
import { EmailChoices, useEmailChoices } from '../../../../../components/message-email-choices';
import { useMessageTemplate } from '../../../../../components/message-template';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { missingHours } from './missing-hours';
import { usePayrollApi } from './payroll-api';
import { PAYROLL_ERRORS, PAYROLL_KEY, periodText } from './payroll-shared';

type Run = Pick<PayrollRun, 'id' | 'payrollClientId' | 'client' | 'periodStart' | 'periodEnd'>;

/**
 * Templates Review 3 M12: a message to the client about one pay period, sent from the payroll
 * action it belongs to. The words come from the firm's Payroll (or Portal Message) templates or
 * are typed; it goes to the client's portal conversation, only when someone sends it. `before`
 * runs once ahead of the message: a retry after a failed message does not repeat it.
 */
export function PayrollMessageDialog({
  run,
  title,
  subject: initialSubject,
  target,
  engagementId,
  before,
  sendLabel = 'Send Message',
  children,
  onSent,
  onClose,
}: {
  run: Run;
  title: string;
  subject: string;
  target: string;
  engagementId: string | undefined;
  before?: () => Promise<unknown>;
  sendLabel?: string;
  /** What staff should know first; `add` puts a line under the message. */
  children?: (add: (line: string) => void) => ReactNode;
  onSent: () => void;
  onClose: () => void;
}) {
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState('');
  const [ready, setReady] = useState(!before);
  const [leaving, setLeaving] = useState(false);
  const add = (line: string) => setBody((b) => (b.trim() ? `${b.trimEnd()}\n\n${line}` : line));
  const template = useMessageTemplate({
    kind: ['PAYROLL', 'PORTAL_MESSAGE'],
    clientId: run.client.id,
    text: `${subject}\n${body}`,
    target,
    onUse: (t) => add(t.text),
  });
  const choices = useEmailChoices(run.client.id);
  const send = useApiMutation(
    async () => {
      if (before && !ready) {
        await before();
        setReady(true);
      }
      return api.messages.create(run.client.id, {
        subject,
        body,
        addToTimeline: true,
        ...(engagementId ? { engagementId } : {}),
        ...(choices.delivery ? { delivery: choices.delivery } : {}),
      });
    },
    { invalidate: ['messages'], onSuccess: onSent },
  );
  const unsaved = body.trim() !== '' || subject !== initialSubject;
  return (
    <>
      <LeaveDialog open={leaving} onStay={() => setLeaving(false)} onLeave={onClose} />
      <Modal
        open={!leaving}
        title={title}
        subtitle={`${run.client.displayName} · ${periodText(run.periodStart, run.periodEnd)}`}
        onClose={() => (unsaved ? setLeaving(true) : onClose())}
      >
        <form
          className="flex flex-col gap-4"
          data-testid="payroll-message"
          onSubmit={(e) => {
            e.preventDefault();
            if (!template.unfilled) send.mutate();
          }}
        >
          {children?.(add)}
          <Input
            label="Subject"
            required
            maxLength={200}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
          {template.picker}
          <Textarea
            label="Message"
            required
            rows={7}
            maxLength={10_000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <p className="text-sm text-muted">
            It goes to the client’s portal conversation, and they get the email you choose here.
          </p>
          <EmailChoices choices={choices} clientName={run.client.displayName} />
          {send.isError ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(send.error, { ...MESSAGE_ERRORS, ...PAYROLL_ERRORS })}
            </p>
          ) : null}
          <Button
            type="submit"
            className="self-end"
            disabled={send.isPending || template.unfilled || !subject.trim() || !body.trim()}
          >
            {send.isPending ? 'Sending…' : sendLabel}
          </Button>
        </form>
      </Modal>
    </>
  );
}

/**
 * M12: Ask for Missing Hours, beside the run's employees while it can still be edited. It says
 * who has no hours yet; the names go into the message only when staff add them. In Employer mode
 * the company runs its own payroll, so there is no client to ask.
 */
export function MissingHoursNotice({
  run,
  className,
  notice,
}: {
  run: Run;
  className: string;
  notice: (text: string, tone: 'success' | 'error') => void;
}) {
  const payroll = usePayrollApi();
  const [open, setOpen] = useState(false);
  const ws = useApiQuery([...PAYROLL_KEY, 'client', run.payrollClientId], () =>
    payroll.getClient(run.payrollClientId),
  );
  if (!ws.data || ws.data.mode === 'EMPLOYER') return null;
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        Ask for Missing Hours
      </button>
      {open ? (
        <PayrollMessageDialog
          run={run}
          engagementId={ws.data.engagementId}
          title="Ask for Missing Hours"
          subject={`Hours needed: ${periodText(run.periodStart, run.periodEnd)}`}
          target="Missing hours"
          onClose={() => setOpen(false)}
          onSent={() => {
            setOpen(false);
            notice('The client was asked for the missing hours in their portal.', 'success');
          }}
        >
          {(add) => <MissingNames runId={run.id} add={add} />}
        </PayrollMessageDialog>
      ) : null}
    </>
  );
}

/** Who has no hours yet, from every line of the run, not only the page on the screen. */
function MissingNames({ runId, add }: { runId: string; add: (line: string) => void }) {
  const payroll = usePayrollApi();
  const lines = useApiQuery([...PAYROLL_KEY, 'lines', runId, 'missing-hours'], async () => {
    const all: PayrollRunLine[] = [];
    for (let page = 1; ; page += 1) {
      const got = await payroll.runLines(runId, { page, pageSize: 100 });
      all.push(...got.items);
      if (got.items.length === 0 || all.length >= got.total) return all;
    }
  });
  const names = missingHours(lines.data ?? []);
  return (
    <div
      className="flex flex-col gap-2 rounded-control border border-border bg-subtle p-3 text-sm text-text"
      data-testid="missing-hours"
    >
      {lines.isPending ? (
        <p>Loading…</p>
      ) : lines.isError ? (
        <p role="alert">{errorMessage(lines.error, PAYROLL_ERRORS)}</p>
      ) : names.length === 0 ? (
        <p>Every hourly employee in this run has hours.</p>
      ) : (
        <>
          <p>No hours yet: {names.join(', ')}.</p>
          <Button
            variant="secondary"
            className="self-start"
            onClick={() => add(`No hours yet for: ${names.join(', ')}.`)}
          >
            Add the names to the message
          </Button>
        </>
      )}
    </div>
  );
}
