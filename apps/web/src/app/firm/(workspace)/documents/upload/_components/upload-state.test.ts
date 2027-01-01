import { DOCUMENT_ERRORS, UPLOAD_LIMITS } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { checkPicked } from './upload-state';

const MB = 1024 * 1024;
const file = (name: string, type: string, bytes = 10) =>
  new File([new Uint8Array(bytes)], name, { type });

describe('checkPicked (a pick on Upload Document or a drop on Quick Upload, R06)', () => {
  it('accepts allowed files and says nothing', () => {
    const pdf = file('a.pdf', 'application/pdf');
    expect(checkPicked([pdf], [], 10 * MB)).toEqual({ accepted: [pdf], problem: null });
  });

  it('leaves out a refused type, an empty file and one over the limit, and names them', () => {
    const pdf = file('ok.pdf', 'application/pdf');
    const exe = file('tool.exe', 'application/x-msdownload');
    const empty = file('empty.pdf', 'application/pdf', 0);
    const big = file('big.pdf', 'application/pdf', 2 * MB);
    const { accepted, problem } = checkPicked([pdf, exe, empty, big], [], MB);
    expect(accepted).toEqual([pdf]);
    expect(problem).toBe(
      `tool.exe, empty.pdf, big.pdf: use ${UPLOAD_LIMITS.typeNames} up to 1 MB.`,
    );
  });

  it('refuses the whole pick when the queue would hold too many files', () => {
    const queued = Array.from({ length: UPLOAD_LIMITS.maxBatchFiles }, (_, i) =>
      file(`q${i}.pdf`, 'application/pdf'),
    );
    expect(checkPicked([file('one-more.pdf', 'application/pdf')], queued, 10 * MB)).toEqual({
      accepted: [],
      problem: DOCUMENT_ERRORS.TOO_MANY_FILES,
    });
  });
});
