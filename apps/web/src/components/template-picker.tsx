'use client';

import { type MessageTemplateKind, type PreviewTemplateRequest } from '@firmivra/types';
import { Button, Modal } from '@firmivra/ui';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '../lib/api';
import { errorCode, errorMessage } from '../lib/errors';
import { useApiMutation, useApiQuery } from '../lib/query';
import { toPlainText } from './template-text';

/** The Templates library page of a kind, where a missing template is set up. */
const LIBRARY: Partial<Record<MessageTemplateKind, { slug: string; noun: string }>> = {
  APPOINTMENT: { slug: 'appointment', noun: 'Appointment' },
  INVOICE_PAYMENT: { slug: 'invoice-payment', noun: 'Invoice & Payment' },
};

/** What the picker gives back: the template's words, and any field it could not fill. */
export interface PickedTemplate {
  templateId: string;
  name: string;
  text: string;
  unresolved: string[];
}

interface TemplatePickerProps {
  /** The one kind that fits here (Appointment for an appointment, Invoice & Payment for invoices). */
  kind: MessageTemplateKind;
  /** The record and client its fields are filled from, when known. */
  context: Pick<PreviewTemplateRequest, 'clientId' | 'appointmentId' | 'invoiceId'>;
  onPick: (picked: PickedTemplate) => void;
  /** The text box it fills (data-target, for tests; the visible name stays "Use a Template"). */
  target: string;
}

/**
 * Templates Review 3 R3-R01: "Use a Template" inside a module. Lists the firm's active templates
 * of the one kind that fits, as the API lets this person see them (access, role and owner are
 * checked by the API). Choosing one fills the text box with its words, filled in from this
 * client and record; the template itself never changes, and the text stays editable. When no
 * template can be used, it says why and links to where it is set up, never a silent dead button.
 */
export function TemplatePicker({ kind, context, onPick, target }: TemplatePickerProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="secondary"

        data-testid="use-template"
        data-target={target}
        onClick={() => setOpen(true)}
      >
        Use a Template
      </Button>
      {open && (
        <PickerDialog
          kind={kind}
          context={context}
          onClose={() => setOpen(false)}
          onPick={(p) => {
            onPick(p);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function PickerDialog({
  kind,
  context,
  onClose,
  onPick,
}: {
  kind: MessageTemplateKind;
  context: TemplatePickerProps['context'];
  onClose: () => void;
  onPick: (picked: PickedTemplate) => void;
}) {
  const library = LIBRARY[kind];
  const list = useApiQuery(['templates', 'picker', kind], () =>
    api.templates.list({
      tab: 'all',
      kind,
      status: 'ACTIVE',
      sort: 'name',
      direction: 'asc',
      page: 1,
      pageSize: 100,
    }),
  );
  const items = list.data?.items ?? [];
  const forbidden = list.isError && errorCode(list.error) === 'FORBIDDEN';
  const setUp = library ? `/templates/library/${library.slug}` : '/templates';

  // Fills the template from this client and record; the template is only read.
  const fill = useApiMutation(
    ({ id }: { id: string; name: string }) =>
      api.templates.preview(
        id,
        Object.fromEntries(Object.entries(context).filter(([, v]) => typeof v === 'string' && v)),
      ),
    {
      onSuccess: (rendered, { id, name }) =>
        onPick({
          templateId: id,
          name,
          text: toPlainText(rendered.body),
          unresolved: rendered.unresolved,
        }),
    },
  );
  const busy = fill.isPending ? fill.variables?.id : null;
  const problem = fill.error ? errorMessage(fill.error) : null;

  return (
    <Modal
      open
      title="Use a Template"
      subtitle="The template's words fill the box, from this client where they are known. You can edit them; the template itself is not changed."
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
      }
    >
      <div className="flex flex-col gap-3" data-testid="template-picker">
        {list.isPending && <p className="text-sm text-muted">Loading templates…</p>}
        {forbidden && (
          <p className="text-sm text-text">
            Your role can&apos;t use templates here. Ask an Owner or Admin for access.
          </p>
        )}
        {list.isError && !forbidden && (
          <p className="text-sm text-text">{errorMessage(list.error)}</p>
        )}
        {list.isSuccess && items.length === 0 && (
          <p className="text-sm text-text" data-testid="template-picker-empty">
            There are no active {library?.noun ?? ''} templates you can use yet.{' '}
            <Link className="font-medium text-link" href={setUp}>
              Set one up in Templates
            </Link>{' '}
            (a draft must be activated first).
          </p>
        )}
        {items.length > 0 && (
          <ul className="max-h-80 overflow-auto" data-testid="template-list">
            {items.map((t) => (
              <li
                key={t.id}
                className="flex items-center justify-between gap-3 border-t border-divider py-2 first:border-t-0"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-heading">{t.name}</span>
                  {t.description && (
                    <span className="block truncate text-xs text-muted">{t.description}</span>
                  )}
                </span>
                <Button
                  variant="secondary"
                  disabled={fill.isPending}
                  aria-label={`Use ${t.name}`}
                  onClick={() => fill.mutate({ id: t.id, name: t.name })}
                >
                  {busy === t.id ? 'Filling…' : 'Use'}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {problem && (
          <p role="alert" className="text-sm text-danger">
            {problem}
          </p>
        )}
        {items.length > 0 && (
          <Link className="text-sm font-medium text-link" href={setUp}>
            Manage {library?.noun ?? ''} templates
          </Link>
        )}
      </div>
    </Modal>
  );
}
