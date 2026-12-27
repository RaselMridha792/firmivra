'use client';

import type { AutomationCatalog } from '@firmivra/types';
import { Button, Input, Modal, Select } from '@firmivra/ui';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { AUTOMATIONS_KEY, AUTOMATION_ERRORS } from './automations-shared';
import { AutomationClientPicker } from './automation-client-picker';

// AU-F31 to F33 (Octavia's Oct 28 review): a member confirms one known external outcome for one
// record and occurrence: never in bulk, only while Manual Event Confirmation is on. It records the
// fact and nothing else. The record comes from its module's own list.

/** The most documents one request lists, newest first. */
const EVIDENCE_LIMIT = 100;

interface Choice {
  id: string;
  label: string;
  /** The occurrence the record suggests: a tax year, a due date, a pay period's end. */
  occurrence: string;
}

export function ConfirmEventDialog({
  catalog,
  onClose,
  onDone,
}: {
  catalog: AutomationCatalog;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const events = catalog.events.filter((e) => e.confirmation);
  const [event, setEvent] = useState(events[0]?.code ?? '');
  const [clientId, setClientId] = useState('');
  const [recordId, setRecordId] = useState('');
  const [occurrence, setOccurrence] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [evidence, setEvidence] = useState('');
  const kind = events.find((e) => e.code === event)?.recordKind ?? '';
  // Automations Review 3 R03: a custom event is about the client itself, named by its reference.
  const isClient = kind === 'client';
  const settings = useApiQuery([...AUTOMATIONS_KEY, 'settings'], () => api.automations.settings());
  const off = settings.data ? !settings.data.manualConfirmationEnabled : false;
  const records = useApiQuery(
    [...AUTOMATIONS_KEY, 'confirm-records', kind, clientId],
    async (): Promise<Choice[]> => {
      if (kind === 'payroll_run') {
        const page = await api.payroll.runs({});
        return page.items.map((r) => ({
          id: r.id,
          label: `${r.clientName} · ${r.periodStart} to ${r.periodEnd}`,
          occurrence: r.periodEnd,
        }));
      }
      if (!clientId) return [];
      if (kind === 'tax_return') {
        const rows = await api.taxReturns.listForClient(clientId);
        return rows.map((r) => ({
          id: r.id,
          label: `${r.taxYear} ${r.formType ?? 'return'}`,
          occurrence: String(r.taxYear),
        }));
      }
      if (kind === 'deadline') {
        const page = await api.compliance.deadlines({ clientId });
        return page.items.map((d) => ({
          id: d.id,
          label: `${d.name} · due ${d.dueOn}`,
          occurrence: d.dueOn,
        }));
      }
      return [];
    },
  );
  // Automations Review 3 R34 (#81, Dec 26): one of the client's own documents may be kept as
  // evidence (the API refuses another client's). A payroll run's row does not say which client it
  // is about, so none is offered there.
  const documents = useApiQuery([...AUTOMATIONS_KEY, 'confirm-evidence', clientId], async () => {
    if (!clientId) return { items: [], more: false };
    const page = await api.documents.list(clientId, { limit: EVIDENCE_LIMIT });
    return { items: page.items, more: page.nextCursor !== null };
  });
  const pick = (id: string) => {
    setRecordId(id);
    setOccurrence(records.data?.find((r) => r.id === id)?.occurrence ?? '');
  };
  const confirm = useApiMutation(
    () =>
      api.automations.confirmEvent({
        event,
        recordId: isClient ? clientId : recordId,
        occurrence,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(evidence ? { evidenceDocumentId: evidence } : {}),
      }),
    { invalidate: [...AUTOMATIONS_KEY] },
  );
  const ready =
    !off &&
    event &&
    (isClient ? clientId && reference.trim() : recordId) &&
    occurrence.trim() &&
    !confirm.isPending;

  return (
    <Modal
      open
      title="Confirm an External Event"
      subtitle="Record one outcome you know, for one record."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!ready}
            onClick={() =>
              confirm.mutate(undefined, { onSuccess: () => onDone('Outcome confirmed.') })
            }
          >
            {confirm.isPending ? 'Confirming…' : 'Confirm'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="confirm-event">
        <p className="text-sm text-text">
          This records a fact you know, once per occurrence; it can&apos;t be changed afterwards. It
          never files, submits, charges or changes the record. Rules waiting for this outcome then
          run.
        </p>
        {off ? (
          <p role="alert" className="text-sm text-danger">
            Manual Event Confirmation is off. An Owner or Admin turns it on in Automation Settings.
          </p>
        ) : null}
        <Select
          label="Outcome *"
          value={event}
          onChange={(e) => {
            setEvent(e.target.value);
            setClientId('');
            setRecordId('');
            setOccurrence('');
            setEvidence('');
          }}
          options={events.map((e) => ({ value: e.code, label: e.label }))}
        />
        {kind !== 'payroll_run' ? (
          <AutomationClientPicker
            value={clientId}
            onChange={(id) => {
              setClientId(id);
              setRecordId('');
              setOccurrence('');
              setEvidence('');
            }}
          />
        ) : null}
        {isClient ? null : (
          <Select
            label="Record *"
            value={recordId}
            onChange={(e) => pick(e.target.value)}
            options={[
              {
                value: '',
                label: records.isPending
                  ? 'Loading…'
                  : (records.data?.length ?? 0) === 0
                    ? 'No records to choose'
                    : 'Choose a record',
              },
              ...(records.data ?? []).map((r) => ({ value: r.id, label: r.label })),
            ]}
          />
        )}
        <div>
          <Input
            label="Occurrence *"
            value={occurrence}
            maxLength={60}
            onChange={(e) => setOccurrence(e.target.value)}
          />
          <p className="mt-1 text-xs text-muted">
            {isClient
              ? 'The date or period this event is for; each one is confirmed once.'
              : 'The year, period or date this outcome is for.'}
          </p>
        </div>
        <div>
          <Input
            label={isClient ? 'Event name *' : 'Reference'}
            value={reference}
            maxLength={200}
            onChange={(e) => setReference(e.target.value)}
          />
          <p className="mt-1 text-xs text-muted">
            {isClient
              ? 'The name rules look for, for example "Signed in person"; never a password.'
              : 'An acknowledgment or confirmation number; never a password.'}
          </p>
        </div>
        <Input
          label="Note"
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
        />
        {clientId ? (
          <div>
            <Select
              label="Evidence document"
              value={evidence}
              onChange={(e) => setEvidence(e.target.value)}
              options={[
                {
                  value: '',
                  label: documents.isPending
                    ? 'Loading…'
                    : documents.isError
                      ? 'Documents are not available'
                      : documents.data.items.length === 0
                        ? 'This client has no documents'
                        : 'No document',
                },
                ...(documents.data?.items ?? []).map((d) => ({ value: d.id, label: d.fileName })),
              ]}
            />
            {documents.isError ? (
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                <p role="alert" className="text-sm text-danger">
                  We could not load this client&apos;s documents.
                </p>
                <Button variant="secondary" onClick={() => void documents.refetch()}>
                  Try Again
                </Button>
              </div>
            ) : null}
            <p className="mt-1 text-xs text-muted">
              {documents.data?.more
                ? `Only this client's newest ${EVIDENCE_LIMIT} documents are listed. `
                : ''}
              The confirmation links to the document you choose, also if it is moved to Trash later.
            </p>
          </div>
        ) : null}
        {confirm.error ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(confirm.error, AUTOMATION_ERRORS)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
