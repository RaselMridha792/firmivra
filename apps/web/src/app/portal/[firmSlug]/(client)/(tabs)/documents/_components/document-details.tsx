'use client';

import { DOCUMENT_ERRORS, type MyDocument, PORTAL_BLOCKED_TEXT } from '@firmivra/types';
import { Button, Modal } from '@firmivra/ui';
import { Download, Eye, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { openLinkInNewTab } from '../../../../../../../lib/open-link';
import { useApiMutation } from '../../../../../../../lib/query';

const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
/** PDFs and pictures open in the browser; anything else only downloads. */
const VIEWABLE = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp']);

const size = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

const STATUS: Record<MyDocument['status'], string> = {
  CHECKING: 'Being checked. You can open it once that is done.',
  READY: 'Ready to view and download',
  BLOCKED: '',
};

/**
 * Client Portal Review 3 R06: one file's details (where it came from, its service and request,
 * its version and status) with the actions this login may take: View (PDFs and pictures, in a new
 * tab), Download, and for the client's own upload, Request Deletion (a message to the firm).
 */
export function DocumentDetailsDialog({
  slug,
  firmName,
  doc,
  onClose,
  onRequestDeletion,
}: {
  slug: string;
  firmName: string;
  doc: MyDocument | null;
  onClose: () => void;
  /** Only when this login may message the firm. */
  onRequestDeletion?: (doc: MyDocument) => void;
}) {
  const view = useApiMutation((id: string) =>
    openLinkInNewTab(() => api.myDocuments(slug).view(id)),
  );
  const download = useApiMutation(async (id: string) => {
    const link = await api.myDocuments(slug).download(id);
    window.location.assign(link.url);
  });
  const close = () => {
    view.reset();
    download.reset();
    onClose();
  };
  const error = view.error ?? download.error;
  return (
    <Modal open={doc !== null} title="Document Details" onClose={close}>
      {doc ? (
        <div className="grid max-w-modal min-w-0 gap-4" data-testid="document-details">
          <p className="font-semibold break-all text-heading">{doc.fileName}</p>
          <dl className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
            <Row label="From">
              {doc.source === 'FIRM'
                ? `Shared by ${firmName}`
                : doc.uploadedBy
                  ? `Uploaded by ${doc.uploadedBy.name}`
                  : 'Uploaded by you'}
            </Row>
            <Row label="Service">{doc.service.title}</Row>
            <Row label="Request">{doc.request?.title ?? 'Not part of a request'}</Row>
            {/* R09: the return the client uploaded it for. */}
            {doc.taxReturn ? <Row label="Tax return">{doc.taxReturn.label}</Row> : null}
            <Row label="Category">{doc.category?.name ?? 'Uncategorized'}</Row>
            <Row label="Tax year">{doc.taxYear ?? 'N/A'}</Row>
            <Row label="Version">
              {doc.version && doc.version > 1
                ? `Version ${doc.version} (replaces an earlier file)`
                : 'Original'}
            </Row>
            <Row label="Uploaded">{day.format(new Date(doc.uploadedAt))}</Row>
            <Row label="Size">{size(doc.sizeBytes)}</Row>
            <Row label="Status">
              {doc.status === 'BLOCKED' ? PORTAL_BLOCKED_TEXT[doc.source] : STATUS[doc.status]}
            </Row>
          </dl>
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(error, DOCUMENT_ERRORS)}
            </p>
          ) : null}
          {doc.status === 'READY' && doc.viewOnly && !VIEWABLE.has(doc.contentType) ? (
            <p className="text-sm text-muted" data-testid="view-only-no-view">
              Your firm shared this file to view only, and this type of file cannot open here. Ask
              the firm for a PDF copy.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {doc.status === 'READY' && VIEWABLE.has(doc.contentType) ? (
              <Button variant="dark" disabled={view.isPending} onClick={() => view.mutate(doc.id)}>
                <Eye aria-hidden className="size-4" /> View
              </Button>
            ) : null}
            {/* R20: a file shared to view only has no Download. */}
            {doc.status === 'READY' && !doc.viewOnly ? (
              <Button
                variant="secondary"
                className="border-firm-primary text-firm-text hover:bg-folder-surface"
                disabled={download.isPending}
                onClick={() => download.mutate(doc.id)}
              >
                <Download aria-hidden className="size-4" /> Download
              </Button>
            ) : null}
            {doc.source === 'MINE' && onRequestDeletion ? (
              <Button
                variant="ghost"
                className="text-firm-text underline"
                onClick={() => onRequestDeletion(doc)}
              >
                <Trash2 aria-hidden className="size-4" /> Request Deletion
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="font-medium text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-text">{children}</dd>
    </>
  );
}
