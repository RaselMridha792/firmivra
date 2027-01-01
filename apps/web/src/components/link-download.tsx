'use client';

import { Button } from '@firmivra/ui';
import { useState } from 'react';
import { errorMessage } from '../lib/errors';

/** BA-07: a business plan version's PDF file name (growth-plan-2027-v2.pdf). */
export const planPdfName = (name: string, version: number) =>
  `${
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'business-plan'
  }-v${version}.pdf`;

/**
 * A file behind a short-lived link: fetches the link, then saves it (Business Advisory: a resource
 * the firm sent as a PDF or its file, B28 and A-X10; a business plan version as a PDF, BA-07).
 */
export function LinkDownload({
  label,
  name,
  fileName,
  fetchLink,
}: {
  label: string;
  /** What the button downloads, for screen readers. */
  name: string;
  fileName: string;
  fetchLink: () => Promise<{ url: string }>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <div className="mt-2 flex flex-col items-start gap-1">
      <Button
        variant="secondary"
        disabled={busy}
        aria-label={`Download ${name}`}
        onClick={async () => {
          setBusy(true);
          setError('');
          try {
            const link = await fetchLink();
            const save = document.createElement('a');
            save.href = link.url;
            save.download = fileName;
            save.rel = 'noopener';
            save.click();
          } catch (e) {
            setError(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? 'Preparing…' : label}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
