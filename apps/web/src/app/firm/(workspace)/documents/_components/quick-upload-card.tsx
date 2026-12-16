'use client';

import { UPLOAD_LIMITS } from '@firmivra/types';
import { Card } from '@firmivra/ui';
import { UploadSimple } from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useFirmDocumentMaxBytes } from '../../../../../lib/document-limit';
import { checkPicked } from '../upload/_components/upload-state';
import { handFiles } from './dropped-files';

/**
 * Opens Frame 1, Upload Document (`/documents/upload`). The accepted-type text is the API's real
 * UPLOAD_LIMITS, not the design's text (which lists .doc and .xls — the API refuses both): R34 PR.
 * Client Portal Review 3 R06: files dropped here are checked as Upload Document checks a pick, then
 * open it with them queued (and a note on any it refused); none allowed says so here. With a
 * client selected on Documents, a click or a drop opens it for that client (the lead's Dec 13
 * review: the page already takes `?clientId=`).
 */
export function QuickUploadCard({ clientId }: { clientId?: string | null }) {
  // DOCUMENTS-LIMIT-01: the firm's own limit, not the platform's 100 MB.
  const maxBytes = useFirmDocumentMaxBytes();
  const router = useRouter();
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const href = clientId
    ? `/documents/upload?clientId=${encodeURIComponent(clientId)}`
    : '/documents/upload';
  return (
    <Card className="p-4" data-testid="quick-upload-card">
      <h2 className="mb-3 text-lg font-bold text-heading">Quick Upload</h2>
      <Link
        href={href}
        data-testid="quick-upload-dropzone"
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          const dropped = [...event.dataTransfer.files];
          if (!dropped.length) return;
          const checked = checkPicked(dropped, [], maxBytes);
          if (!checked.accepted.length) {
            setProblem(checked.problem);
            return;
          }
          handFiles(checked.accepted, checked.problem);
          router.push(href);
        }}
        className={`flex flex-col items-center gap-3 rounded-lg border border-dashed border-action px-4 py-8 text-center hover:bg-folder-surface ${over ? 'bg-folder-surface' : ''}`}
      >
        <UploadSimple weight="bold" className="size-8 text-action" aria-hidden="true" />
        <span className="font-semibold text-heading">
          Drag &amp; drop files here
          <br />
          or click to upload
        </span>
      </Link>
      {problem ? (
        <p role="alert" className="mt-3 text-sm font-medium text-danger">
          {problem}
        </p>
      ) : null}
      <p className="mt-3 text-center text-xs text-muted">
        Supports {UPLOAD_LIMITS.typeNames}
        <br />
        (Max {Math.floor(maxBytes / (1024 * 1024))} MB per file)
      </p>
    </Card>
  );
}
