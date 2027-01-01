'use client';

import {
  ESIGN_ERRORS,
  ESIGN_MERGE_LABELS,
  type EsignFieldType,
  type EsignMergeKey,
  type EsignRecipient,
} from '@firmivra/types';
import { Badge, Button, Checkbox, Input, Select } from '@firmivra/ui';
import { useId, useState } from 'react';
import { FIELD_TYPE_LABELS } from '../../../../../../../../components/esign/field-labels';
import { IMAGE_PROBLEM, pngOfImage } from '../../../../../../../../components/esign/png-of-image';
import { api } from '../../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../../lib/errors';
import type { FieldDraft } from './field-draft';

/** "Filled in by" for the sender: the field is filled before the request is sent. */
export const SENDER = 'sender';

/** The fields the sender can fill before sending: ones that hold text. */
const SENDER_TYPES: readonly EsignFieldType[] = [
  'PRINTED_NAME',
  'TEXT',
  'EMAIL',
  'PHONE',
  'ADDRESS',
  'PREPARER_IMAGE',
];
export const senderCanFill = (type: EsignFieldType) => SENDER_TYPES.includes(type);

/** What a sender field shows on the page: its value, or the merge field (flagged when missing). */
export function senderText(f: FieldDraft, values: Partial<Record<EsignMergeKey, string | null>>) {
  if (f.type === 'PREPARER_IMAGE') {
    const name = f.label || FIELD_TYPE_LABELS.PREPARER_IMAGE;
    return f.value ? name : `${name}: choose an image`;
  }
  let text = f.value || 'Enter a value';
  if (f.mergeKey) {
    const value = values[f.mergeKey];
    text =
      value === null
        ? `${ESIGN_MERGE_LABELS[f.mergeKey]}: missing`
        : (value ?? ESIGN_MERGE_LABELS[f.mergeKey]);
  }
  return f.label ? `${f.label}: ${text}` : text;
}

/** The selected field's settings: who fills it, its label, a sender field's value, and actions. */
export function FieldPanel({
  requestId,
  f,
  signers,
  values,
  mergeFailed,
  onChange,
  onDuplicate,
  onRemove,
}: {
  requestId: string;
  f: FieldDraft;
  signers: EsignRecipient[];
  /** Each merge field's value for this request; null when the record has none. */
  values: Partial<Record<EsignMergeKey, string | null>>;
  /** The merge values could not be loaded. */
  mergeFailed: boolean;
  onChange: (patch: Partial<FieldDraft>) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  const sender = f.recipientId === null;
  const missing = f.mergeKey !== null && values[f.mergeKey] === null;
  return (
    <div data-testid="field-panel" className="flex flex-col gap-3 border-t border-border pt-4">
      <h3 className="font-semibold text-heading">{FIELD_TYPE_LABELS[f.type]}</h3>
      <Select
        label="Filled in by"
        disabled={f.type === 'PREPARER_IMAGE' || f.type === 'TIMESTAMP'}
        value={f.recipientId ?? SENDER}
        onChange={(e) =>
          onChange(
            e.target.value === SENDER
              ? // The sender fills it before sending: nothing is left for a signer to complete.
                { recipientId: null, required: false }
              : // A signer types their own answer: the sender's value goes.
                { recipientId: e.target.value, mergeKey: null, value: '' },
          )
        }
        options={[
          ...signers.map((s) => ({ value: s.id, label: s.name })),
          ...(senderCanFill(f.type) ? [{ value: SENDER, label: 'You, before sending' }] : []),
        ]}
      />
      {f.type === 'TIMESTAMP' ? (
        <p className="text-sm text-muted" data-testid="timestamp-note">
          Filled by the server in the firm&apos;s time zone when the signer signs. It cannot be
          typed.
        </p>
      ) : null}
      {f.type === 'PREPARER_IMAGE' ? (
        <p className="text-sm text-muted" data-testid="preparer-image-note">
          Placed by staff before sending. A signer never fills it in.
        </p>
      ) : null}
      <Input
        label="Label (optional)"
        maxLength={200}
        value={f.label}
        onChange={(e) => onChange({ label: e.target.value })}
      />
      {f.type === 'PREPARER_IMAGE' && (
        <PreparerImage
          // Another field's upload or message never shows here.
          key={f.key}
          requestId={requestId}
          value={f.value}
          onChange={(value) => onChange({ value })}
        />
      )}
      {sender && f.type !== 'PREPARER_IMAGE' && (
        <>
          <Select
            label="Fill with"
            value={f.mergeKey ?? ''}
            onChange={(e) =>
              onChange({ mergeKey: (e.target.value || null) as EsignMergeKey | null, value: '' })
            }
            options={[
              { value: '', label: 'A value you type' },
              ...Object.entries(ESIGN_MERGE_LABELS).map(([value, label]) => ({ value, label })),
            ]}
          />
          {f.mergeKey ? (
            <span data-testid="merge-chip">
              <Badge tone={missing || mergeFailed ? 'danger' : 'neutral'}>
                {mergeFailed
                  ? 'The merge values could not be loaded.'
                  : missing
                    ? `No ${ESIGN_MERGE_LABELS[f.mergeKey].toLowerCase()} on file. Add it to the record, or choose "A value you type".`
                    : `Will show: ${values[f.mergeKey] ?? '…'}`}
              </Badge>
            </span>
          ) : (
            <Input
              label="Value"
              maxLength={500}
              value={f.value}
              onChange={(e) => onChange({ value: e.target.value })}
            />
          )}
        </>
      )}
      {!sender && (
        <Checkbox
          label="Required"
          checked={f.required}
          onChange={(e) => onChange({ required: e.target.checked })}
        />
      )}
      {f.type === 'DROPDOWN' && (
        <Input
          label="Choices (comma-separated)"
          value={f.options.join(', ')}
          onChange={(e) =>
            onChange({
              options: e.target.value
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            })
          }
        />
      )}
      {f.type === 'RADIO' && (
        <>
          <Input
            label="Choice value"
            value={f.options[0] ?? ''}
            onChange={(e) => onChange({ options: [e.target.value] })}
          />
          <Input
            label="Group name"
            value={f.groupKey ?? ''}
            onChange={(e) => onChange({ groupKey: e.target.value })}
          />
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" onClick={onDuplicate}>
          Duplicate
        </Button>
        <Button variant="ghost" onClick={onRemove}>
          Remove
        </Button>
      </div>
    </div>
  );
}

/** FS-N07: the picture staff place on the page: a PNG or JPG, shown as it will print. */
function PreparerImage({
  requestId,
  value,
  onChange,
}: {
  requestId: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const inputId = useId();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const url = api.esign.fieldImageUrl(requestId, value);
  async function choose(file: File) {
    setBusy(true);
    setProblem(undefined);
    try {
      const png = await pngOfImage(file);
      if (png) onChange((await api.esign.addFieldImage(requestId, { png })).value);
      else setProblem(IMAGE_PROBLEM);
    } catch (error) {
      setProblem(errorMessage(error, ESIGN_ERRORS));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-2" data-testid="preparer-image">
      {url && (
        // eslint-disable-next-line @next/next/no-img-element -- behind the session, never optimized
        <img
          src={url}
          alt="The image on this field"
          className="h-20 self-start rounded-control border border-border object-contain"
        />
      )}
      <label
        htmlFor={inputId}
        className={`inline-flex min-h-11 cursor-pointer items-center justify-center self-start rounded-control border border-border px-4 py-2 text-sm font-medium text-heading hover:bg-brand-50 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus ${busy ? 'pointer-events-none opacity-60' : ''}`}
      >
        {busy ? 'Adding…' : value ? 'Change image' : 'Choose image (PNG or JPG)'}
        <input
          id={inputId}
          type="file"
          accept="image/png,image/jpeg,.png,.jpg,.jpeg"
          disabled={busy}
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void choose(file);
          }}
        />
      </label>
      {problem && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
    </div>
  );
}
