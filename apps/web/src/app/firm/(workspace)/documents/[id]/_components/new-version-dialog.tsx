'use client';

import { DOCUMENT_ERRORS, type LibraryDocument, UPLOAD_LIMITS } from '@firmivra/types';
import { Button, Modal } from '@firmivra/ui';
import { useId, useState } from 'react';
import { api } from '../../../../../../lib/api';
import { useFirmDocumentMaxBytes } from '../../../../../../lib/document-limit';
import { errorMessage } from '../../../../../../lib/errors';
import { uploadFile } from '../../../../../../lib/upload';

const ACCEPT = Object.entries(UPLOAD_LIMITS.types)
  .flatMap(([type, endings]) => [type, ...endings])
  .join(',');

/** Who sees the new version: what the API keeps from the file it replaces, and what it does not. */
function visibilityText(doc: LibraryDocument): string {
  if (doc.direction === 'FIRM_TO_CLIENT')
    return 'The client sees this file, so they will see the new version as soon as it is uploaded and checked. To look at it first, turn off Client Visibility before you upload.';
  return doc.visibleToClient
    ? 'This file is shared with the client. The new version is not: share it again after you upload it.'
    : 'The client does not see this file, and they will not see the new version.';
}

/**
 * Upload new version: the chosen file replaces the document, keeping its client, service, folder,
 * type, year and tags. The old file stays in Version History.
 */
export function NewVersionDialog({
  doc,
  onClose,
  onUploaded,
}: {
  doc: LibraryDocument;
  onClose: () => void;
  onUploaded: (newId: string) => void;
}) {
  const inputId = useId();
  const maxBytes = useFirmDocumentMaxBytes();
  const [file, setFile] = useState<File | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [problem, setProblem] = useState('');
  const busy = percent !== null;

  async function upload() {
    if (!file) return;
    setPercent(0);
    setProblem('');
    try {
      const saved = await uploadFile(file, {
        maxBytes,
        start: (facts) =>
          api.documentLibrary.createUpload({
            clientId: doc.client.id,
            serviceId: doc.service.id,
            categoryId: doc.category?.id ?? null,
            folderId: doc.folder?.id ?? null,
            taxYear: doc.taxYear,
            ...(doc.description ? { description: doc.description } : {}),
            tags: doc.tags,
            shareWithClient: doc.direction === 'FIRM_TO_CLIENT',
            replacesId: doc.id,
            ...facts,
          }),
        finish: (uploadToken) => api.documents.confirmUpload({ uploadToken }),
        onProgress: setPercent,
      });
      onUploaded(saved.id);
    } catch (e) {
      setProblem(errorMessage(e, DOCUMENT_ERRORS));
      setPercent(null);
    }
  }

  return (
    <Modal
      open
      title="Upload new version"
      subtitle={`Replaces version ${doc.versionNo} of ${doc.fileName}`}
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!file || busy} onClick={() => void upload()}>
            {busy ? `Uploading… ${percent}%` : 'Upload'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm" data-testid="new-version">
        <label htmlFor={inputId} className="flex flex-col gap-1 font-medium text-heading">
          New file
          <input
            id={inputId}
            type="file"
            accept={ACCEPT}
            disabled={busy}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setProblem('');
            }}
          />
        </label>
        <p className="text-muted">
          {UPLOAD_LIMITS.typeNames}, up to {Math.floor(maxBytes / 1_048_576)} MB. The old file stays
          in Version History.
        </p>
        <p className="text-text" data-testid="new-version-visibility">
          {visibilityText(doc)}
        </p>
        {problem ? (
          <p role="alert" className="text-danger">
            {problem}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
