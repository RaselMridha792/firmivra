'use client';

import { MESSAGE_ATTACHMENTS_MAX, UPLOAD_LIMITS } from '@firmivra/types';
import { Button, Select } from '@firmivra/ui';
import { Paperclip, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { api } from '../../../../../../../lib/api';
import { documentMaxBytes } from '../../../../../../../lib/document-limit';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiQuery } from '../../../../../../../lib/query';
import { uploadFile } from '../../../../../../../lib/upload';
import { usePortal } from '../../../../layout';
import type { MessageDraft } from './message-draft';

const ACCEPT = Object.entries(UPLOAD_LIMITS.types)
  .flatMap(([type, endings]) => [type, ...endings])
  .join(',');

/** What the API answers when a file can't go on a message, in the client's words. */
export const ATTACH_ERRORS: Record<string, string> = {
  FILE_BLOCKED: 'One of the files failed its security check. Remove it and try again.',
  ATTACHMENT_TYPE:
    "Your firm doesn't accept this kind of file in messages. Remove it and try again.",
  ATTACHMENT_TOO_LARGE:
    'One of the files is larger than your firm accepts in messages. Remove it and try again.',
  NOT_FOUND: "One of the files can't be attached. Remove it and try again.",
};

type Files = MessageDraft['files'];

/**
 * R11: secure files on the client's message. A file goes up as a My Documents upload to one of the
 * client's open services (the same upload, scan and limits as My Documents), then rides on the
 * message by its id. With no open service there is nowhere to file it: the button is off and the
 * screen says why; the message itself can still be sent.
 */
export function AttachFiles({
  slug,
  files,
  onChange,
  disabled,
}: {
  slug: string;
  files: Files;
  onChange: (files: Files) => void;
  disabled?: boolean;
}) {
  const { business } = usePortal();
  const pickerRef = useRef<HTMLInputElement>(null);
  const targets = useApiQuery(['my-upload-targets', slug], () =>
    api.myDocuments(slug).uploadTargets(),
  );
  const open = targets.data ? [...targets.data.tax, ...targets.data.business] : [];
  const [serviceId, setServiceId] = useState('');
  const chosen = open.find((t) => t.serviceId === serviceId) ?? open[0];
  const [busy, setBusy] = useState<{ name: string; percent: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const full = files.length >= MESSAGE_ATTACHMENTS_MAX;

  const upload = async (picked: File[]) => {
    if (!chosen || !targets.data) return;
    setError(null);
    let next = files;
    for (const file of picked.slice(0, MESSAGE_ATTACHMENTS_MAX - files.length)) {
      setBusy({ name: file.name, percent: 0 });
      try {
        const saved = await uploadFile(file, {
          start: (facts) =>
            api.myDocuments(slug).createUpload({
              serviceId: chosen.serviceId,
              requestId: null,
              categoryId: null,
              taxYear: chosen.taxYear ?? null,
              ...facts,
            }),
          finish: (uploadToken) => api.myDocuments(slug).confirmUpload({ uploadToken }),
          maxBytes: documentMaxBytes(targets.data.maxFileSizeMb),
          onProgress: (percent) => setBusy({ name: file.name, percent }),
        });
        next = [...next, { id: saved.id, fileName: saved.fileName }];
        onChange(next);
      } catch (e) {
        setError(`${file.name}: ${errorMessage(e)}`);
        break;
      }
    }
    setBusy(null);
    if (pickerRef.current) pickerRef.current.value = '';
  };

  if (targets.isPending) return null;
  const unavailable = targets.isError || open.length === 0;
  return (
    <div className="grid gap-2" data-testid="attach-files">
      {files.length ? (
        <ul aria-label="Attached files" className="grid gap-1">
          {files.map((f) => (
            <li
              key={f.id}
              className="flex min-w-0 items-center gap-2 rounded-card bg-folder-surface px-2 py-1 text-sm"
            >
              <Paperclip aria-hidden className="size-4 shrink-0 text-firm-text" />
              <span className="min-w-0 flex-1 truncate text-text">{f.fileName}</span>
              <button
                type="button"
                className="rounded-control p-1 text-firm-text hover:bg-folder-hover"
                aria-label={`Remove ${f.fileName}`}
                disabled={disabled || busy !== null}
                onClick={() => onChange(files.filter((x) => x.id !== f.id))}
              >
                <X aria-hidden className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {!unavailable && open.length > 1 ? (
        <Select
          label="File attachments under"
          value={chosen?.serviceId ?? ''}
          disabled={disabled || busy !== null}
          onChange={(e) => setServiceId(e.target.value)}
          options={open.map((t) => ({ value: t.serviceId, label: t.title }))}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={pickerRef}
          type="file"
          multiple
          accept={ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => void upload([...(e.target.files ?? [])])}
        />
        <Button
          type="button"
          variant="secondary"
          className="border-folder-border! text-firm-text! hover:bg-folder-surface! enabled:cursor-pointer"
          disabled={unavailable || disabled || busy !== null || full}
          onClick={() => pickerRef.current?.click()}
        >
          <Paperclip aria-hidden className="size-4" /> Attach Files
        </Button>
        {busy ? (
          <span role="status" className="text-sm text-muted">
            Uploading {busy.name}… {busy.percent}%
          </span>
        ) : null}
      </div>
      <p className="text-xs text-muted">
        {targets.isError
          ? "Attaching files isn't available right now. You can still send your message."
          : open.length === 0
            ? `You can attach files once you have an open service with ${business.name}. You can still send your message.`
            : full
              ? `You can attach up to ${MESSAGE_ATTACHMENTS_MAX} files.`
              : 'Files are uploaded securely, checked for viruses and kept in My Documents.'}
      </p>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
