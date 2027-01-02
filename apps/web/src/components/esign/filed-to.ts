import { ESIGN_SIGNED_CATEGORY, type EsignRequestDetail } from '@firmivra/types';

type Filing = Pick<
  EsignRequestDetail,
  'status' | 'client' | 'engagement' | 'finalDocumentId' | 'certificateDocumentId'
>;

/**
 * FS-R32: where the signed copy is filed, as the client's Documents show it
 * ("Client › Documents › Service › Signed Documents"). Null until a client and a service are chosen.
 */
export function filedPath(r: Pick<Filing, 'client' | 'engagement'>): string | null {
  if (!r.client || !r.engagement) return null;
  return [r.client.displayName, 'Documents', r.engagement.title, ESIGN_SIGNED_CATEGORY].join(' › ');
}

export type FiledFile = { id: string; label: string; testId: string };

/** FS-R32: the filed signed PDF and certificate, once the request is completed and filed. */
export function filedFiles(r: Filing): FiledFile[] {
  if (r.status !== 'COMPLETED') return [];
  const files: FiledFile[] = [];
  if (r.finalDocumentId)
    files.push({ id: r.finalDocumentId, label: 'Signed document', testId: 'filed-final' });
  if (r.certificateDocumentId)
    files.push({
      id: r.certificateDocumentId,
      label: 'Completion certificate',
      testId: 'filed-certificate',
    });
  return files;
}
