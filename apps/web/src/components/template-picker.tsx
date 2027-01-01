'use client';

import {
  type MessageTemplateKind,
  type PreviewTemplateRequest,
  type RenderedTemplate,
} from '@firmivra/types';
import { Badge, Button, Modal, Textarea } from '@firmivra/ui';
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
  // Templates M07 and M14: a payment email, a follow-up message and a document request's words.
  DOCUMENT_REQUEST: { slug: 'document-request', noun: 'Document Request' },
  EMAIL: { slug: 'email', noun: 'Email' },
  PORTAL_MESSAGE: { slug: 'portal-message', noun: 'Portal Message' },
};

/** What the picker gives back: the template's words, with every field filled or taken out. */
export interface PickedTemplate {
  templateId: string;
  name: string;
  text: string;
  /** M07: the template's subject, filled the same way (null when the kind has none). */
  subject: string | null;
}

interface TemplatePickerProps {
  /** The one kind that fits here (Appointment for an appointment, Invoice & Payment for invoices). */
  kind: MessageTemplateKind;
  /** The record and client its fields are filled from, when known. */
  context: Pick<PreviewTemplateRequest, 'clientId' | 'appointmentId' | 'invoiceId'>;
  /**
   * Values the screen holds that are not saved yet (an appointment's new time), by field name.
   * They win over the saved record's.
   */
  values?: Record<string, string>;
  onPick: (picked: PickedTemplate) => void;
  /** The text box it fills (data-target, for tests; the visible name stays "Use a Template"). */
  target: string;
  /** R3-R03: how the words go out, in the screen's words (shown before they are used). */
  channel: string;
  /** The longest text the box takes. */
  maxLength: number;
  /** M07: templates that fit what this is about come first, marked Suggested (by name). */
  suggest?: (name: string) => boolean;
  /** R3-R12: it goes out by email with the firm's footer, so the review shows the footer too. */
  emailed?: boolean;
}

/**
 * Templates Review 3 R3-R01: "Use a Template" inside a module. Lists the firm's active templates
 * of the one kind that fits, as the API lets this person see them (access, role and owner are
 * checked by the API). Choosing one fills the text box with its words, filled in from this
 * client and record; the template itself never changes, and the text stays editable. When no
 * template can be used, it says why and links to where it is set up, never a silent dead button.
 */
export function TemplatePicker({
  kind,
  context,
  values,
  onPick,
  target,
  channel,
  maxLength,
  suggest,
  emailed,
}: TemplatePickerProps) {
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
          values={values}
          channel={channel}
          maxLength={maxLength}
          suggest={suggest}
          emailed={emailed}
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
  values,
  channel,
  maxLength,
  suggest,
  emailed,
  onClose,
  onPick,
}: {
  kind: MessageTemplateKind;
  context: TemplatePickerProps['context'];
  values?: TemplatePickerProps['values'];
  channel: string;
  maxLength: number;
  suggest?: TemplatePickerProps['suggest'];
  emailed?: boolean;
  onClose: () => void;
  onPick: (picked: PickedTemplate) => void;
}) {
  // R3-R03: the chosen template, filled, shown for review before it is used.
  const [review, setReview] = useState<{ id: string; name: string; rendered: RenderedTemplate }>();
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
  const all = list.data?.items ?? [];
  const suggested = (name: string) => suggest?.(name) ?? false;
  // Suggested first, each group in name order (the list's own order).
  const items = [...all.filter((t) => suggested(t.name)), ...all.filter((t) => !suggested(t.name))];
  const forbidden = list.isError && errorCode(list.error) === 'FORBIDDEN';
  const setUp = library ? `/templates/library/${library.slug}` : '/templates';

  // Fills the template from this client and record; the template is only read.
  const fill = useApiMutation(
    ({ id }: { id: string; name: string }) =>
      api.templates.preview(id, {
        ...Object.fromEntries(
          Object.entries(context).filter(([, v]) => typeof v === 'string' && v),
        ),
        // These words reach a person: never made-up values, and the screen's own unsaved ones.
        live: true,
        ...(values && {
          sample: Object.fromEntries(
            Object.entries(values)
              .filter(([, v]) => v)
              .map(([k, v]) => [k, v.slice(0, 500)]),
          ),
        }),
      }),
    {
      onSuccess: (rendered, { id, name }) => setReview({ id, name, rendered }),
    },
  );
  if (review) {
    return (
      <ReviewStep
        {...review}
        channel={channel}
        maxLength={maxLength}
        emailed={emailed}
        onBack={() => setReview(undefined)}
        onClose={onClose}
        onUse={(text) =>
          onPick({
            templateId: review.id,
            name: review.name,
            text,
            subject: review.rendered.subject ? toPlainText(review.rendered.subject) : null,
          })
        }
      />
    );
  }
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
                  <span className="block truncate text-sm font-medium text-heading">
                    {t.name}
                    {suggested(t.name) && (
                      <span className="ml-2 inline-block align-middle">
                        <Badge tone="info">Suggested</Badge>
                      </span>
                    )}
                  </span>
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

/**
 * R3-R03: before the words are used, who they go to, how, and exactly what they say. Edits here
 * change only this copy; the template itself is never changed.
 */
function ReviewStep({
  name,
  rendered,
  channel,
  maxLength,
  emailed,
  onBack,
  onClose,
  onUse,
}: {
  name: string;
  rendered: RenderedTemplate;
  channel: string;
  maxLength: number;
  emailed?: boolean;
  onBack: () => void;
  onClose: () => void;
  onUse: (text: string) => void;
}) {
  const [text, setText] = useState(() => toPlainText(rendered.body).slice(0, maxLength));
  const to = rendered.recipient;
  const footer =
    emailed && (rendered.branding?.footer || rendered.branding?.disclaimer)
      ? rendered.branding
      : null;
  // A field still in the words would reach the client as [Field]: they fill it or take it out.
  const left = rendered.unresolved.filter((u) =>
    text.toLowerCase().includes(`[${u.toLowerCase()}]`),
  );
  return (
    <Modal
      open
      title="Review before you use it"
      subtitle="Edit the words for this client if you need to. The template itself is not changed."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onBack}>
            Back
          </Button>
          <Button disabled={!text.trim() || left.length > 0} onClick={() => onUse(text)}>
            Use these words
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="template-review">
        <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[8rem_1fr]">
          <dt className="text-muted">Template</dt>
          <dd className="text-heading">{name}</dd>
          <dt className="text-muted">Goes to</dt>
          <dd className="text-heading" data-testid="review-recipient">
            {to
              ? `${to.name}${to.email ? ` · ${to.email}` : ''}`
              : 'No client chosen yet: the client’s fields are not filled'}
          </dd>
          <dt className="text-muted">Sent as</dt>
          <dd className="text-heading" data-testid="review-channel">
            {channel}
          </dd>
        </dl>
        {left.length > 0 && (
          <p role="alert" className="rounded-lg bg-warning-soft p-3 text-sm text-warning">
            Not filled: {left.map((u) => `[${u}]`).join(', ')}. Replace or remove these to use the
            words.
          </p>
        )}
        <Textarea
          label="Words to use"
          rows={8}
          maxLength={maxLength}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {footer && (
          <div className="flex flex-col gap-1 text-sm" data-testid="review-footer">
            <p className="text-muted">Your firm’s footer is added under these words:</p>
            {footer.footer && <p className="whitespace-pre-line text-heading">{footer.footer}</p>}
            {footer.disclaimer && (
              <p className="text-xs whitespace-pre-line text-muted">{footer.disclaimer}</p>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
