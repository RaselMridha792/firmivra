import { megabytes } from '@firmivra/types';
import type { FileRejection } from '@firmivra/ui';

/**
 * What a screen says of the files its picker refused (`onReject` of FileDropzone): each by its
 * name, with the true reason. Kept on screen beside the result of the files that did go.
 */
export function refusedFiles(
  rejections: readonly { file: { name: string }; reason: FileRejection['reason'] }[],
  /** The picker's own rules; `types` as the screen names them ("PDF, JPG or PNG"). */
  rules: { types: string; maxBytes: number; maxFiles?: number },
): string {
  const why = {
    type: `is not a ${rules.types} file.`,
    size: `is larger than ${megabytes(rules.maxBytes)}.`,
    count: `is more than the ${(rules.maxFiles ?? 1) === 1 ? 'one file' : `${rules.maxFiles} files`} allowed.`,
  };
  return `Not uploaded: ${rejections.map(({ file, reason }) => `${file.name} ${why[reason]}`).join(' ')}`;
}
