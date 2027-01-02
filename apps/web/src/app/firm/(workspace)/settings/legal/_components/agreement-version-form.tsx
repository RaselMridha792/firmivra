'use client';

import {
  AcknowledgmentKey,
  AGREEMENT_ERRORS,
  type AgreementVersion,
  PublishAgreementVersionRequest,
} from '@firmivra/types';
import { Button, Card, Checkbox, Input } from '@firmivra/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRef, useState } from 'react';
import { type FieldErrors, type Resolver, useFieldArray, useForm, useWatch } from 'react-hook-form';
import { readPdfText } from '../../../../../../components/esign/pdf-text';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation } from '../../../../../../lib/query';
import { useUnsavedChanges } from '../../../../../../lib/unsaved';
import { TextArea } from '../../../../setup/_components/fields';
import { type PdfChoice, PdfPicker } from './agreement-pdf';
import { otherServicesNamed } from './agreement-service';
import { AGREEMENTS } from './agreements-shared';

const MAX_BOXES = 8;

type Box = { key: string; label: string; text: string; required: boolean };
type Values = {
  title: string;
  effectiveDate: string;
  bodyMarkdown: string;
  acknowledgments: Box[];
};

/**
 * A box keeps its key across versions; a new one gets a key from its label ("I have read it"
 * becomes box_i_have_read_it), made unique within the version.
 */
function withKeys(boxes: Box[]) {
  const valid = (key: string) => AcknowledgmentKey.safeParse(key).success;
  const used = new Set(boxes.filter((b) => valid(b.key)).map((b) => b.key));
  return boxes.map((box, index) => {
    if (valid(box.key)) return box;
    const base = `box_${box.label.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`
      .replace(/_+$/, '')
      .slice(0, 36);
    let key = base.length > 4 ? base : `box_${index + 1}`;
    for (let n = 2; used.has(key); n++) key = `${base}_${n}`;
    used.add(key);
    return { ...box, key };
  });
}

const toBody = (
  values: Values,
  expected: number | null,
  pdfFileId: string | null = null,
): PublishAgreementVersionRequest => ({
  expectedCurrentVersion: expected,
  pdfFileId,
  title: values.title,
  bodyMarkdown: values.bodyMarkdown,
  effectiveDate: values.effectiveDate || null,
  acknowledgments: withKeys(values.acknowledgments),
});

/** The contract's own checks on the request the form makes, plus the firm-wide box rule. */
const contract = zodResolver(PublishAgreementVersionRequest);
const resolverFor =
  (expected: number | null, firmWide: boolean): Resolver<Values> =>
  async (values, context, options) => {
    const result = await contract(toBody(values, expected), context, options as never);
    const errors: FieldErrors<Values> = { ...(result.errors as FieldErrors<Values>) };
    if (firmWide && !values.acknowledgments.some((box) => box.required)) {
      errors.acknowledgments = {
        type: 'validate',
        message: 'The firm-wide agreement needs a required box.',
      };
    }
    return Object.keys(errors).length > 0 ? { values: {}, errors } : { values, errors: {} };
  };

type PdfText = { kind: 'reading' | 'filled' | 'none' } | { kind: 'offer'; text: string };

/** What happened with the uploaded PDF's text. */
function PdfTextNote({ state, onUse }: { state: PdfText | null; onUse: (text: string) => void }) {
  if (!state) return null;
  return (
    <div role="status" data-testid="pdf-text-note" className="flex flex-col gap-2 text-sm">
      {state.kind === 'reading' ? <p className="text-muted">Reading the PDF&apos;s text…</p> : null}
      {state.kind === 'filled' ? (
        <p className="text-text">
          The agreement text below is from this PDF. Check it before you publish: clients read and
          sign this text.
        </p>
      ) : null}
      {state.kind === 'none' ? (
        <p className="text-danger">
          We couldn&apos;t read any text in this PDF. It may be a scan. Enter or paste the agreement
          text below.
        </p>
      ) : null}
      {state.kind === 'offer' ? (
        <>
          <p className="text-text">
            This PDF&apos;s text is different from the agreement text below. Clients read and sign
            the text below.
          </p>
          <div>
            <Button variant="secondary" onClick={() => onUse(state.text)}>
              Use the PDF&apos;s text
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}

/** Publishes the next version, starting from the current one. Versions never change. */
export function AgreementVersionForm({
  agreementId,
  firmWide,
  service,
  services,
  current,
}: {
  agreementId: string;
  firmWide: boolean;
  /** The service it is for; null on the firm-wide one. */
  service: string | null;
  /** Every service of the firm that can have an agreement. */
  services: string[];
  current: AgreementVersion | null;
}) {
  const expected = current?.version ?? null;
  const form = useForm<Values>({
    resolver: resolverFor(expected, firmWide),
    defaultValues: {
      title: current?.title ?? '',
      effectiveDate: '',
      bodyMarkdown: current?.bodyMarkdown ?? '',
      acknowledgments: current?.acknowledgments ?? [],
    },
  });
  // SH-04.3: another service's agreement put here by mistake is said before it is published.
  // By its text alone: a right title over the wrong text is the mistake to catch.
  const body = useWatch({ control: form.control, name: 'bodyMarkdown' });
  const others = service ? otherServicesNamed(body, service, services) : [];
  const boxes = useFieldArray({ control: form.control, name: 'acknowledgments' });
  // The current version's PDF stays unless it is replaced or removed (a published PDF is CLEAN).
  const [pdf, setPdf] = useState<PdfChoice | null>(
    current?.pdf ? { ...current.pdf, scanStatus: 'CLEAN' } : null,
  );
  const publish = useApiMutation(
    (body: PublishAgreementVersionRequest) => api.agreements.publish(agreementId, body),
    { invalidate: AGREEMENTS },
  );
  // SH-02.1: an uploaded document sets the agreement. Clients read and sign the text, so it is
  // filled in from the PDF for the firm to check; text already written is replaced only on request.
  const [fromPdf, setFromPdf] = useState<PdfText | null>(null);
  const readingRef = useRef(0);
  const fillText = (text: string) => {
    form.setValue('bodyMarkdown', text, { shouldDirty: true, shouldValidate: true });
    setFromPdf({ kind: 'filled' });
  };
  async function readText(file: File) {
    const mine = ++readingRef.current;
    setFromPdf({ kind: 'reading' });
    const text = await file
      .arrayBuffer()
      .then((bytes) => readPdfText(new Uint8Array(bytes)))
      .catch(() => '');
    if (mine !== readingRef.current) return;
    const written = form.getValues('bodyMarkdown').trim();
    if (!text) setFromPdf({ kind: 'none' });
    else if (!written) fillText(text);
    else setFromPdf(written === text ? null : { kind: 'offer', text });
  }
  const issues = form.formState.errors;
  // CC-8: leaving with this unsaved asks first.
  useUnsavedChanges(form.formState.isDirty && !publish.isSuccess);
  const next = (current?.version ?? 0) + 1;

  return (
    <Card title={`Write version ${next}`}>
      <form
        onSubmit={form.handleSubmit((values) =>
          publish.mutate(toBody(values, expected, pdf?.fileId ?? null)),
        )}
        noValidate
        className="flex flex-col gap-4"
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Input
              label="Title"
              maxLength={200}
              error={issues.title?.message}
              {...form.register('title')}
            />
          </div>
          <Input
            label="Effective date (optional)"
            type="date"
            error={issues.effectiveDate?.message}
            {...form.register('effectiveDate')}
          />
        </div>
        <PdfPicker
          value={pdf}
          onChange={(next) => {
            readingRef.current++;
            setFromPdf(null);
            setPdf(next);
          }}
          onUploaded={(file) => void readText(file)}
        />
        <PdfTextNote state={fromPdf} onUse={fillText} />
        <TextArea
          label="Agreement text"
          rows={12}
          error={issues.bodyMarkdown?.message}
          {...form.register('bodyMarkdown')}
        />
        <div role="status">
          {others.length > 0 ? (
            <p
              data-testid="agreement-other-service"
              className="rounded-control border border-warning bg-warning-soft p-3 text-sm text-heading"
            >
              Check this text: it is for {service}, but it mentions {others.join(' and ')} and never{' '}
              {service}. Clients of {service} will read and sign it.
            </p>
          ) : null}
        </div>
        <fieldset className="flex flex-col gap-3">
          <legend className="text-sm font-medium text-text">Boxes the signer ticks</legend>
          {boxes.fields.map((field, index) => (
            <div
              key={field.id}
              data-testid="agreement-box"
              className="flex flex-col gap-3 rounded-control border border-border p-4"
            >
              <Input
                label="Box label"
                maxLength={120}
                error={issues.acknowledgments?.[index]?.label?.message}
                {...form.register(`acknowledgments.${index}.label`)}
              />
              <TextArea
                label="Box text"
                rows={2}
                error={issues.acknowledgments?.[index]?.text?.message}
                {...form.register(`acknowledgments.${index}.text`)}
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Checkbox
                  label="Required to submit"
                  {...form.register(`acknowledgments.${index}.required`)}
                />
                <Button variant="ghost" onClick={() => boxes.remove(index)}>
                  Remove box
                </Button>
              </div>
            </div>
          ))}
          {issues.acknowledgments?.message || issues.acknowledgments?.root?.message ? (
            <p className="text-xs text-danger">
              {issues.acknowledgments.message ?? issues.acknowledgments.root?.message}
            </p>
          ) : null}
          <Button
            variant="secondary"
            disabled={boxes.fields.length >= MAX_BOXES}
            onClick={() => boxes.append({ key: '', label: '', text: '', required: true })}
          >
            Add a box
          </Button>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={publish.isPending}>
            {publish.isPending ? 'Publishing…' : `Publish version ${next}`}
          </Button>
          {publish.error ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(publish.error, AGREEMENT_ERRORS)}
            </p>
          ) : null}
        </div>
      </form>
    </Card>
  );
}
