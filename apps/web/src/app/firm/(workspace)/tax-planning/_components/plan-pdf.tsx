'use client';

import type { ApiBinaryFile } from '@firmivra/types';
import { Button, Modal } from '@firmivra/ui';
import { DownloadSimple, FilePdf } from '@phosphor-icons/react';
import { type ReactNode, useState } from 'react';
import { PdfPages } from '../../../../../components/esign/pdf-pages';
import { api } from '../../../../../lib/api';
import { saveBytes } from '../../../../../lib/save-file';
import { linkBtn, planError, subtle } from './tp-shared';

/**
 * Tax Planning Review 3 (R01): a plan's PDF, in Review & Save and in its versions. Preview PDF
 * shows the file here; Download PDF saves it under the name the API gave it (the plan's name, tax
 * year and version). `version` is a kept version, drawn as it was kept; without one it is the plan
 * as it is now, which the PDF marks Draft until the plan is finalized. Either way the file is made
 * for the person who asked: nothing is sent to the client.
 */
export interface PlanPdf {
  preview: (version?: number) => void;
  download: (version?: number) => void;
  /** The request in flight (`preview`, `download-2`...), to keep its button from a second click. */
  busy: string | undefined;
  /** The preview dialog, while one is open. */
  dialog: ReactNode;
}

const keyOf = (what: 'preview' | 'download', version?: number) =>
  version === undefined ? what : `${what}-${version}`;

export function usePlanPdf(
  planId: string,
  onNotice: (text: string, tone: 'success' | 'error') => void,
): PlanPdf {
  const [busy, setBusy] = useState<string>();
  const [shown, setShown] = useState<{ file: ApiBinaryFile; version: number | undefined }>();

  const get = async (what: 'preview' | 'download', version?: number) => {
    if (busy) return undefined;
    setBusy(keyOf(what, version));
    try {
      return await api.taxPlanning.planPdf(planId, version, what);
    } catch (e) {
      onNotice(`The PDF could not be made. ${planError(e)}`, 'error');
      return undefined;
    } finally {
      setBusy(undefined);
    }
  };
  const preview = (version?: number) =>
    void get('preview', version).then((file) => file && setShown({ file, version }));
  const download = (version?: number) =>
    void get('download', version).then((file) => {
      if (!file) return;
      saveBytes(file);
      onNotice(`Downloaded ${file.name}. Nothing was sent to the client.`, 'success');
    });

  return {
    preview,
    download,
    busy,
    dialog: shown ? (
      <Modal
        open
        title="Preview PDF"
        subtitle={`${shown.file.name}. A preview for you: nothing is sent to the client.`}
        onClose={() => setShown(undefined)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setShown(undefined)}>
              Close
            </Button>
            <Button
              disabled={busy !== undefined}
              onClick={() => download(shown.version)}
              data-testid="plan-pdf-preview-download"
            >
              Download PDF
            </Button>
          </>
        }
      >
        <div
          className="h-[60vh] overflow-auto rounded-card border border-border bg-canvas p-2"
          data-testid="plan-pdf-preview"
          data-file={shown.file.name}
        >
          <PdfPages source={shown.file.bytes} label={shown.file.name} />
        </div>
      </Modal>
    ) : null,
  };
}

/** Preview PDF and Download PDF for the plan as it is now, or for one kept version. */
export function PlanPdfButtons({
  pdf,
  version,
  compact,
}: {
  pdf: PlanPdf;
  version?: number;
  /** A version's row: links, named for the version. */
  compact?: boolean;
}) {
  const of = version === undefined ? '' : ` of version ${version}`;
  const style = compact ? linkBtn : subtle;
  return (
    <>
      <button
        type="button"
        className={style}
        aria-label={`Preview PDF${of}`}
        data-testid={compact ? 'version-pdf-preview' : 'plan-pdf-preview-open'}
        disabled={pdf.busy !== undefined}
        onClick={() => pdf.preview(version)}
      >
        {compact ? null : <FilePdf aria-hidden weight="bold" className="size-4" />}
        {pdf.busy === keyOf('preview', version) ? 'Preparing…' : 'Preview PDF'}
      </button>
      <button
        type="button"
        className={style}
        aria-label={`Download PDF${of}`}
        data-testid={compact ? 'version-pdf-download' : 'plan-pdf-download'}
        disabled={pdf.busy !== undefined}
        onClick={() => pdf.download(version)}
      >
        {compact ? null : <DownloadSimple aria-hidden weight="bold" className="size-4" />}
        {pdf.busy === keyOf('download', version) ? 'Preparing…' : 'Download PDF'}
      </button>
    </>
  );
}
