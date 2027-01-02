'use client';

import { ESIGN_ERRORS, type EsignAttachment } from '@firmivra/types';
import { Button, Card } from '@firmivra/ui';
import { PageState } from '../../../../../../../components/page-state';
import { fileSize } from '../../../../../../../components/message-files';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';

const count = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;

interface SignerFilesProps {
  id: string;
  /** Someone who may still add a file has not finished. */
  waiting: boolean;
  save: (url: string) => void;
}

/** The files signers added while signing: each saves through a 5-minute link. */
export function SignerFiles({ id, waiting, save }: SignerFilesProps) {
  const files = useApiQuery(['esign', 'requests', id, 'attachments'], () =>
    api.esign.attachments(id),
  );
  const download = useApiMutation((file: EsignAttachment) =>
    api.esign.downloadAttachment(id, file.id),
  );
  return (
    <PageState query={files} isEmpty={() => false}>
      {(d) => (
        <Card data-testid="signer-files">
          <h2 className="mb-4 font-display text-2xl text-heading">Files from signers</h2>
          {d.items.length + d.checking + d.blocked === 0 && (
            <p className="text-sm text-muted">
              {waiting ? 'Files show here once a signer finishes.' : 'No files were added.'}
            </p>
          )}
          <ul className="flex flex-col gap-4">
            {d.items.map((f) => (
              <li key={f.id} className="flex flex-col items-start gap-2 text-sm">
                <p className="max-w-full wrap-anywhere text-text">
                  {f.fileName} <span className="text-muted">({fileSize(f.sizeBytes)})</span>
                </p>
                <p className="text-xs text-muted">
                  {f.fieldLabel ? `${f.fieldLabel}, from ` : 'From '}
                  {f.recipientName}
                </p>
                <Button
                  variant="secondary"
                  aria-label={`Download ${f.fileName}`}
                  disabled={download.isPending}
                  onClick={() => download.mutate(f, { onSuccess: ({ url }) => save(url) })}
                >
                  Download
                </Button>
              </li>
            ))}
          </ul>
          {d.checking > 0 && (
            <p className="mt-4 text-xs text-muted">
              {count(d.checking)} being checked for viruses.
            </p>
          )}
          {d.blocked > 0 && (
            <p className="mt-4 text-xs text-danger">
              {count(d.blocked)} blocked by the virus check.
            </p>
          )}
          {download.error && (
            <p role="alert" className="mt-2 text-sm text-danger">
              {errorMessage(download.error, ESIGN_ERRORS)}
            </p>
          )}
        </Card>
      )}
    </PageState>
  );
}
