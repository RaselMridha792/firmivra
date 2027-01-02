'use client';

import {
  megabytes,
  STAFF_DOCUMENT_LIMITS,
  type StaffDocument,
  type StaffDocumentType,
} from '@firmivra/types';
import { Button, FileDropzone, Modal, Select, Skeleton } from '@firmivra/ui';
import { useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { refusedFiles } from '../../../../../../lib/refused-files';
import { uploadFile } from '../../../../../../lib/upload';
import { NOT_LOADED } from '../../_components/quiet-card';
import { DOCUMENT_TYPES } from '../../new/_components/wizard-parts';
import { MEMBER_ERRORS, longDate } from './staff-parts';

const DOCUMENT_ERRORS: Record<string, string> = {
  ...MEMBER_ERRORS,
  DOCUMENT_NOT_READY: 'This file is still being checked. Try again in a moment.',
  FORBIDDEN: 'Only an Owner or an Admin can open staff documents.',
};

const SCAN: Record<StaffDocument['scanStatus'], string> = {
  PENDING: 'Being checked',
  CLEAN: 'Ready',
  INFECTED: 'Blocked',
  FAILED: 'Check failed',
};

const DOCS_KEY = (id: string) => ['staff', 'documents', id];

/**
 * Staff Review 3 R03, the Documents section: the member's staff documents (`api.staff.documents`,
 * Owner and Admin only). Each file is uploaded, opened and archived on its own, at once, apart
 * from the page's Save Changes. `mayChange` off (My Profile, or a member you may not edit) leaves
 * the list and View.
 */
export function StaffDocuments({ id, mayChange }: { id: string; mayChange: boolean }) {
  const documents = useApiQuery(DOCS_KEY(id), () => api.staff.documents(id));
  const [type, setType] = useState<StaffDocumentType>('OTHER');
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [refused, setRefused] = useState('');
  const [archiving, setArchiving] = useState<StaffDocument | null>(null);
  const archive = useApiMutation((docId: string) => api.staff.archiveDocument(id, docId), {
    invalidate: DOCS_KEY(id),
  });
  const rows = documents.data ?? [];

  const upload = async (files: File[]) => {
    setNote(null);
    setRefused('');
    let done = 0;
    let lastError = '';
    for (const file of files) {
      setBusy(file.name);
      try {
        await uploadFile(file, {
          start: (facts) =>
            api.staff.createDocumentUpload(id, {
              ...facts,
              contentType: facts.contentType as never,
              type,
            }),
          finish: (uploadToken) => api.staff.confirmDocumentUpload(id, { uploadToken }),
          maxBytes: STAFF_DOCUMENT_LIMITS.maxBytes,
        });
        done += 1;
      } catch (e) {
        lastError = errorMessage(e, DOCUMENT_ERRORS);
      }
    }
    setBusy('');
    await documents.refetch();
    setNote(
      lastError
        ? {
            text: `${done} of ${files.length} file${files.length === 1 ? '' : 's'} added. ${lastError}`,
            error: true,
          }
        : { text: `${done} file${done === 1 ? '' : 's'} added.` },
    );
  };

  const view = async (doc: StaffDocument) => {
    setNote(null);
    try {
      const link = await api.staff.documentLink(id, doc.id);
      window.open(link.url, '_blank', 'noopener,noreferrer');
    } catch (e) {
      setNote({ text: errorMessage(e, DOCUMENT_ERRORS), error: true });
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="staff-documents-section">
      {mayChange ? (
        <div className="grid items-start gap-4 lg:grid-cols-[2fr_3fr]">
          <Select
            label="Document type for new files"
            options={Object.entries(DOCUMENT_TYPES).map(([value, label]) => ({ value, label }))}
            value={type}
            disabled={!!busy}
            onChange={(e) => setType(e.target.value as StaffDocumentType)}
          />
          <FileDropzone
            label="Staff documents"
            multiple
            accept={['.pdf', '.jpg', '.jpeg', '.png', '.doc', '.docx']}
            maxBytes={STAFF_DOCUMENT_LIMITS.maxBytes}
            title="Drag & drop files here or click to upload"
            hints={[
              'Accepted formats: PDF, JPG, PNG, DOC, DOCX',
              `Max size: ${megabytes(STAFF_DOCUMENT_LIMITS.maxBytes)} per file`,
            ]}
            onFiles={(chosen) => void upload(chosen)}
            onReject={(rejections) => {
              setNote(null);
              setRefused(
                refusedFiles(rejections, {
                  types: 'PDF, JPG, PNG, DOC or DOCX',
                  maxBytes: STAFF_DOCUMENT_LIMITS.maxBytes,
                }),
              );
            }}
          />
        </div>
      ) : null}
      {busy ? (
        <p role="status" className="text-sm text-muted">
          Uploading {busy}…
        </p>
      ) : note ? (
        <p
          role={note.error ? 'alert' : 'status'}
          data-testid="documents-note"
          className={`text-sm ${note.error ? 'text-danger' : 'text-success'}`}
        >
          {note.text}
        </p>
      ) : null}
      {refused ? (
        <p role="alert" className="text-sm wrap-anywhere text-danger">
          {refused}
        </p>
      ) : null}
      <div className="relative min-w-0 overflow-x-auto rounded-lg border border-divider">
        <table className="w-full text-left text-sm" data-testid="staff-documents">
          <caption className="sr-only">Staff documents</caption>
          <thead className="bg-table-head text-xs text-text">
            <tr>
              <th scope="col" className="px-3 py-2 font-semibold">
                File
              </th>
              <th scope="col" className="px-3 py-2 font-semibold">
                Document Type
              </th>
              <th scope="col" className="px-3 py-2 font-semibold">
                Added
              </th>
              <th scope="col" className="px-3 py-2 font-semibold">
                Status
              </th>
              <th scope="col" className="px-3 py-2 font-semibold">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {documents.isPending ? (
              <tr>
                <td colSpan={5} className="px-3 py-3">
                  <Skeleton className="h-10" />
                </td>
              </tr>
            ) : documents.isError ? (
              <tr>
                <td colSpan={5} className="px-3 py-4 text-muted">
                  {NOT_LOADED}
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-4 text-muted">
                  No staff documents yet.
                </td>
              </tr>
            ) : (
              rows.map((doc) => (
                <tr key={doc.id} className="border-t border-divider" data-testid="document-row">
                  <td className="min-w-40 px-3 py-2 font-medium break-all text-heading">
                    {doc.fileName}
                  </td>
                  <td className="px-3 py-2">{DOCUMENT_TYPES[doc.type]}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {longDate(doc.createdAt)}
                    {doc.uploadedBy ? (
                      <span className="block text-xs text-muted">by {doc.uploadedBy}</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{SCAN[doc.scanStatus]}</td>
                  <td className="px-3 py-2">
                    <span className="flex justify-end gap-2">
                      <button
                        type="button"
                        disabled={doc.scanStatus !== 'CLEAN'}
                        onClick={() => void view(doc)}
                        className="inline-flex min-h-9 items-center text-sm font-semibold text-link hover:underline disabled:cursor-not-allowed disabled:text-muted disabled:no-underline"
                      >
                        View<span className="sr-only"> {doc.fileName}</span>
                      </button>
                      {mayChange ? (
                        <button
                          type="button"
                          onClick={() => {
                            archive.reset();
                            setArchiving(doc);
                          }}
                          className="inline-flex min-h-9 items-center text-sm font-semibold text-danger hover:underline"
                        >
                          Archive<span className="sr-only"> {doc.fileName}</span>
                        </button>
                      ) : null}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {archiving ? (
        <Modal
          open
          title="Archive Document"
          subtitle={`${archiving.fileName} leaves this list. The file is kept, not deleted.`}
          onClose={() => setArchiving(null)}
          footer={
            <>
              <Button
                variant="secondary"
                disabled={archive.isPending}
                onClick={() => setArchiving(null)}
              >
                Keep It
              </Button>
              <Button
                disabled={archive.isPending}
                onClick={() =>
                  archive.mutate(archiving.id, {
                    onSuccess: () => {
                      setNote({ text: `${archiving.fileName} archived.` });
                      setArchiving(null);
                    },
                  })
                }
              >
                {archive.isPending ? 'Archiving…' : 'Archive'}
              </Button>
            </>
          }
        >
          {archive.error ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(archive.error, DOCUMENT_ERRORS)}
            </p>
          ) : (
            <p className="text-sm text-text">
              Staff documents are for the firm’s Owner and Admins. Archiving is written to the audit
              log.
            </p>
          )}
        </Modal>
      ) : null}
    </div>
  );
}
